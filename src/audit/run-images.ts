/**
 * The images a run asks: beside a crawl's page fetches, and before the rules.
 */
import type { AuditContext } from '../types.js';
import type { CrawledPage } from '../crawler/index.js';
import type { CrawlReport } from '../crawler/crawl-types.js';
import { countRequests, type RequestTally } from '../net/fetch.js';
import type { UrlInfo, UrlService } from '../net/url-service.js';
import { getRuleById } from '../rules/registry.js';
import { checkImages, EarlyImageChecks, SINGLE_PAGE_IMAGE_BUDGET_MS, type ImageBudget } from '../site/image-checks.js';
import type { Heard } from '../site/file-words.js';
import type { ResolvedAuditorOptions } from './auditor-options.js';
import type { CheckProgress } from './check-progress.js';
import type { RuleSelection } from './rule-selection.js';

/** What a crawl's image checks may take: its time limit, and the pause between two requests to a host */
export interface ImageLimits {
  deadline?: number;
  hostDelayMs?: number | ((host: string) => number);
}

/** The images are spaced like the pages were, a Crawl-delay included */
export function imageDelay({ hosts, crawlDelay }: Pick<CrawlReport, 'hosts' | 'crawlDelay'>, perHostDelayMs: number): ImageLimits['hostDelayMs'] {
  const startDelayMs = Math.max(perHostDelayMs, crawlDelay?.delayMs ?? 0);
  const hostDelays = new Map(hosts?.map(({ host, crawlDelayMs = 0 }) => [host, Math.max(perHostDelayMs, crawlDelayMs)]));
  return hosts ? (host) => hostDelays.get(host) ?? startDelayMs : startDelayMs;
}

/** `images-broken`'s options: what limits the image checks, and the requests for scripts and stylesheets */
export function imageLimitOptions(rules: RuleSelection): Pick<ImageBudget, 'maxPerPage' | 'maxUrls'> & { maxSeconds: number } {
  const options = rules.optionsFor(getRuleById('images-broken')!);
  return { maxPerPage: Number(options['max_per_page']), maxUrls: Number(options['max_urls']), maxSeconds: Number(options['max_seconds']) };
}

/** One run's image checks: those made beside a crawl's page fetches, and the rest */
export class RunImages {
  /** What the images past each page's first 20 may take, set once the crawl is over */
  limits: ImageLimits = {};
  /** The requests made during the crawl */
  readonly earlyRequests: RequestTally = { requests: 0 };
  /** How far the requests got that were dropped at the time limit */
  readonly heard: Heard = new Map();
  private early?: EarlyImageChecks;

  constructor(
    private readonly rules: RuleSelection,
    private readonly options: Pick<ResolvedAuditorOptions, 'perHostDelayMs' | 'signal'>
  ) {}

  /**
   * Start asking the images on other hosts while a crawl fetches its pages.
   * Their requests count as the image checks', not the crawl's.
   */
  askDuringCrawl(urls: UrlService): (page: CrawledPage) => void {
    const options = this.checkOptions();
    if (!options) return () => {};
    const checks = new EarlyImageChecks(urls, {
      maxPerPage: options.maxPerPage,
      maxUrls: options.maxUrls,
      srcOnly: options.srcOnly,
      heard: this.heard,
      hostDelayMs: this.options.perHostDelayMs,
      ...(this.options.signal && { signal: this.options.signal }),
    });
    this.early = checks;
    return (page) => countRequests(this.earlyRequests, () => checks.add(page.context.images));
  }

  /** Stop taking images from the crawl; what they answered, when it asked any */
  async finishEarly(): Promise<Map<string, UrlInfo> | undefined> {
    return this.early?.finish();
  }

  /**
   * Ask every image on `contexts` once, and hand each context the answers
   * before its rules run. Skipped when none of the rules that read them will
   * run. The budget is `images-broken`'s options; a single page gives the
   * images past its first 20 half a minute, and a crawl with a time limit
   * what is left of it.
   */
  async ask(urls: UrlService | undefined, contexts: AuditContext[], crawl: boolean, progress?: CheckProgress): Promise<void> {
    const options = this.checkOptions();
    if (!options || contexts.length === 0) return;
    const { deadline, hostDelayMs = this.options.perHostDelayMs } = crawl ? this.limits : {};
    const known = await this.finishEarly();
    const check = await checkImages(
      urls!,
      contexts,
      {
        maxPerPage: options.maxPerPage,
        maxUrls: options.maxUrls,
        srcOnly: options.srcOnly,
        heard: this.heard,
        budgetMs: crawl ? options.maxSeconds * 1000 : SINGLE_PAGE_IMAGE_BUDGET_MS,
        ...(deadline !== undefined && { deadline }),
        hostDelayMs,
        onStart: (total, checked, left) => progress?.begin('images', total, checked, left),
        ...(this.options.signal && { signal: this.options.signal }),
      },
      known
    );
    for (const context of contexts) context.imageCheck = check;
  }

  /** `images-broken`'s options, which bound the image check, and the files its readers need; null when no rule that reads it will run */
  private checkOptions(): (Pick<ImageBudget, 'maxPerPage' | 'maxUrls' | 'srcOnly'> & { maxSeconds: number }) | null {
    const rule = getRuleById('images-broken');
    if (!rule || !['images-broken', 'images-size', 'images-responsive'].some((id) => this.rules.willRun(id))) return null;
    return {
      ...imageLimitOptions(this.rules),
      srcOnly: !this.rules.willRun('images-size') && !this.rules.willRun('images-broken'),
    };
  }
}
