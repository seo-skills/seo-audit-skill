/**
 * The links and images a run asks before its rules read the answers.
 */
import type { AuditContext, UrlInfo } from '../types.js';
import { finalUrlOf } from '../crawler/url-filter.js';
import type { UrlService } from '../net/url-service.js';
import { internalLinkTargets } from '../rules/links/link-targets.js';
import { getRuleById } from '../rules/registry.js';
import { rethrowIfAborted } from '../shared/errors.js';
import {
  checkExternalLinks,
  EXTERNAL_LINKS_DISABLED,
  externalLinksExtras,
  SINGLE_PAGE_BUDGET_MS,
  type ExternalLinksExtras,
} from '../site/external-links.js';
import { observedFinalStatus } from '../site/first-hops.js';
import type { AuditRun } from './audit-run.js';
import { CheckProgress } from './check-progress.js';
import type { ResolvedAuditorOptions } from './auditor-options.js';
import type { RuleSelection } from './rule-selection.js';

type CheckOptions = Pick<ResolvedAuditorOptions, 'externalLinks' | 'onExternalLinks' | 'onLinkChecks' | 'onWaiting' | 'signal'>;
type CheckRun = Pick<AuditRun, 'urls' | 'images' | 'phases' | 'externalLinks'>;

/**
 * Link checks started at a time. The run's request limits, far below this,
 * decide how many are in flight; the rest of a large site's uncrawled links
 * wait as strings, not as requests, and in the same order. High enough that
 * one slow host of several does not hold the others up.
 */
const LINKS_IN_HAND = 200;
/** The same for the links asked once more, and how many of those in a row may stay without an answer */
const RETRIES_IN_HAND = 4;
const RETRIES_IN_VAIN = 5;

/**
 * Run the checks, telling how far they are. That says what they wait for; the
 * requests of the rules after them tell `onWaiting`, as a crawl's pages do.
 */
async function whileChecking(urls: UrlService | undefined, options: CheckOptions, progress: CheckProgress, checks: () => Promise<unknown>): Promise<void> {
  const tellWaiting: UrlService['onRefused'] = (refusal) => options.onWaiting?.({ ...refusal, reason: 'rate-limited' });
  if (urls) urls.onRefused = options.onLinkChecks ? undefined : tellWaiting;
  await progress.during(checks);
  if (urls) urls.onRefused = tellWaiting;
}

/** Ask the external links and the images of a page audited alone */
export async function askForPage(run: CheckRun, context: AuditContext, rules: RuleSelection, options: CheckOptions): Promise<void> {
  const progress = new CheckProgress(run.urls, options.onLinkChecks);
  await whileChecking(run.urls, options, progress, () =>
    Promise.all([
      askExternalLinks(run.urls, [context], false, rules, options, progress).then((report) => {
        run.externalLinks = report;
      }),
      run.images.ask(run.urls, [context], false, progress),
    ])
  );
}

/**
 * Ask what the rules need to know about the links and images of a crawl's
 * pages. The site's link checks, the external ones and the images run side by
 * side, in the site's request pool and the external one, before any rule that
 * reads their answers. A crawl asked for images on other hosts while it
 * fetched pages.
 */
export async function askForCrawl(run: CheckRun, audited: AuditContext[], rules: RuleSelection, options: CheckOptions): Promise<void> {
  const progress = new CheckProgress(run.urls, options.onLinkChecks);
  await whileChecking(run.urls, options, progress, () => Promise.all([
    run.phases.time('ownLinkChecks', () => askOwnLinks(run.urls, audited, rules, options.signal, progress)),
    audited.some((context) => !context.externalLinks)
      ? run.phases.time('externalChecks', async () => {
          run.externalLinks = await askExternalLinks(run.urls, audited, true, rules, options, progress);
        })
      : undefined,
    audited.some((context) => !context.imageCheck)
      ? run.phases.time('imageChecks', () => run.images.ask(run.urls, audited, true, progress), {
          ms: 0,
          get requests() {
            return run.images.earlyRequests.requests;
          },
        })
      : undefined,
  ]));
}

/**
 * Check every external link on `contexts` once, and hand each context the
 * answers before its rules run.
 *
 * With `[external_links] enabled = false` every context is told so, whatever
 * rules run: the rules that fetch an external share image or paired page
 * read that too. Otherwise skipped unless `links-external-valid` or
 * `links-external-redirect` will run. A crawl uses `links-external-valid`'s
 * `max_urls` and `max_seconds`; a single page gets 30 seconds.
 *
 * @returns The run's external link report, when `links-external-valid` ran
 */
async function askExternalLinks(
  urls: UrlService | undefined,
  contexts: AuditContext[],
  crawl: boolean,
  rules: RuleSelection,
  options: Pick<ResolvedAuditorOptions, 'externalLinks' | 'onExternalLinks'>,
  progress: CheckProgress
): Promise<ExternalLinksExtras | undefined> {
  if (contexts.length === 0) return undefined;
  if (options.externalLinks.enabled === false) {
    for (const context of contexts) context.externalLinks = EXTERNAL_LINKS_DISABLED;
    return undefined;
  }

  const rule = getRuleById('links-external-valid');
  const listsBroken = rules.willRun('links-external-valid');
  if (!rule || (!listsBroken && !rules.willRun('links-external-redirect'))) return undefined;
  const limits = rules.optionsFor(rule);
  const maxUrls = Number(limits['max_urls']);
  const budgetMs = crawl ? Number(limits['max_seconds']) * 1000 : SINGLE_PAGE_BUDGET_MS;
  const check = await checkExternalLinks(urls!, contexts, { maxUrls, budgetMs }, (targets, checked) => {
    progress.begin('external-links', targets, checked);
    options.onExternalLinks?.(targets);
  });
  for (const context of contexts) context.externalLinks = check;
  // The run's list of broken targets is `links-external-valid`'s finding
  return listsBroken ? externalLinksExtras(check) : undefined;
}

/**
 * Ask the status of every internal link target on `contexts` once, before
 * scoring and in the site's own request pool: the answers
 * `links-broken-internal` reads. A target the crawl already fetched or
 * checked is read from what it answered then, as the rule does, so it is
 * not asked. One that got no answer is asked once more after the others.
 * Skipped when the rule will not run.
 */
async function askOwnLinks(
  urls: UrlService | undefined,
  contexts: AuditContext[],
  rules: RuleSelection,
  signal: AbortSignal | undefined,
  progress: CheckProgress
): Promise<void> {
  if (!rules.willRun('links-broken-internal')) return;
  const targets = new Set<string>();
  for (const context of contexts) {
    for (const href of internalLinkTargets(context.links, finalUrlOf(context))) {
      if (observedFinalStatus(context.site, href) === undefined) targets.add(href);
    }
  }
  let checked = 0;
  progress.begin('own-links', targets.size, () => checked);
  const askAll = async (hrefs: ReadonlySet<string>, inHand: number, ask: (href: string) => Promise<UrlInfo>, onAnswer: (href: string, info: UrlInfo) => void) => {
    const waiting = hrefs.values();
    const worker = async () => {
      for (const href of waiting) {
        try {
          onAnswer(href, await ask(href));
        } catch (error) {
          // An unanswered check is the rule's to read; a cancelled run stops
          rethrowIfAborted(error, signal);
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(inHand, hrefs.size) }, worker));
  };
  const unanswered = new Set<string>();
  await askAll(targets, LINKS_IN_HAND, (href) => urls!.status(href).finally(() => checked++), (href, { failure }) => {
    if (failure === 'timeout' || failure === 'network') unanswered.add(href);
  });
  // ikea.com's /cat/dogs-39570/ timed out here and answered a rule's request
  // minutes later, yet stayed in the report as not checked
  let silentInRow = 0;
  await askAll(
    unanswered,
    RETRIES_IN_HAND,
    // A site that answers none of them now is left alone
    (href) => (silentInRow >= RETRIES_IN_VAIN ? urls!.status(href) : urls!.statusAgain(href)),
    (_, { status }) => {
      silentInRow = status === 0 ? silentInRow + 1 : 0;
    }
  );
}
