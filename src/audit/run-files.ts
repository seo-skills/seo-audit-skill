/**
 * The run's one look at the files its pages use: what `context.fileCheck`
 * holds, and what is stored with the audit.
 */
import type { AuditContext } from '../types.js';
import { judgeAgainstRobots, onOrigin, type RobotsSnapshot } from '../crawler/robots.js';
import { getUserAgent } from '../crawler/user-agent.js';
import type { UrlService } from '../net/url-service.js';
import { checkFiles } from '../site/file-checks.js';
import { sameSite } from '../site/resources.js';
import { FILE_CHECKS_MS, FILE_CHECKS_SHARE, UNANSWERED_SHARE, type Heard } from '../site/file-words.js';
import type { ResolvedAuditorOptions } from './auditor-options.js';
import type { CheckProgress } from './check-progress.js';
import { imageLimitOptions, type ImageLimits } from './run-images.js';
import type { RuleSelection } from './rule-selection.js';

/** The rules about the files of a page: with none of them on, no script or stylesheet is requested */
export const FILE_RULES: readonly string[] = ['redirect-resource-broken', 'redirect-resource-chain', 'redirect-resource-loop', 'redirect-resource-once', 'perf-download-weight'];

/** Most time for one file, a body that does not end included */
const FILE_REQUEST_MS = 10_000;

export class RunFiles {
  constructor(
    private readonly rules: RuleSelection,
    private readonly options: Pick<ResolvedAuditorOptions, 'perHostDelayMs' | 'signal' | 'respectRobots' | 'externalLinks' | 'timeout'>
  ) {}

  /**
   * Hand each context what came of the run's files. Called when the image
   * checks are over: it reads their answers, and takes none of their time.
   *
   * Its own requests, for scripts, stylesheets and the images that are no
   * `<img>`, have the image checks' `max_per_page` and `max_urls`, and one time
   * limit together: {@link FILE_CHECKS_MS}, or half of `crawlMs`. A host
   * that has answered nothing gets less: a tenth in place of the half. A file of the
   * site that robots.txt keeps from this crawler is not asked for, nor is one a
   * redirect leads to, unless the run ignores robots.txt.
   *
   * @param crawlMs - How long the crawl read pages; null for a page audited alone
   * @param heard - What the image checks heard of the images they dropped
   */
  async ask(urls: UrlService | undefined, contexts: AuditContext[], crawlMs: number | null, limits: ImageLimits, progress?: CheckProgress, heard?: Heard): Promise<void> {
    if (contexts.length === 0) return;
    const { maxPerPage, maxUrls } = imageLimitOptions(this.rules);
    const { signal, perHostDelayMs, timeout } = this.options;
    const { deadline, hostDelayMs = perHostDelayMs } = crawlMs === null ? {} : limits;
    const check = await checkFiles(contexts, contexts.find((context) => context.imageCheck)?.imageCheck, {
      service: urls!,
      budget: {
        maxPerPage,
        maxUrls,
        budgetMs: Math.max(FILE_CHECKS_MS, (crawlMs ?? 0) * FILE_CHECKS_SHARE),
        unansweredMs: Math.max(FILE_CHECKS_MS, (crawlMs ?? 0) * UNANSWERED_SHARE),
        requestMs: Math.min(timeout, FILE_REQUEST_MS),
        hostDelayMs,
        ...(deadline !== undefined && { deadline }),
        ...(signal && { signal }),
        onStart: (total, checked, left) => progress?.begin('files', total, checked, left),
      },
      refuse: this.refusals(contexts),
      ...(heard && { heard }),
    });
    for (const context of contexts) context.fileCheck = check;
  }

  /** Why a file is not requested; null when it may be */
  private refusals(contexts: AuditContext[]): (url: string) => string | null {
    if (!FILE_RULES.some((ruleId) => this.rules.willRun(ruleId))) return () => 'not asked: no check about files was on';
    const site = contexts[0]!.url;
    const robots = new Set<RobotsSnapshot>(this.options.respectRobots ? contexts.flatMap(({ robotsTxt }) => robotsTxt ?? []) : []);
    const agent = getUserAgent();
    return (url) => {
      if (this.options.externalLinks.enabled === false && !sameSite(url, site)) return 'not asked: requests to other sites are turned off';
      const read = [...robots].find(({ origin }) => onOrigin(url, origin));
      return read && !judgeAgainstRobots(read, url, agent).allowed ? 'not asked: robots.txt disallows it' : null;
    };
  }
}
