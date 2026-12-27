/**
 * The links and images a run asks before its rules read the answers.
 */
import type { AuditContext } from '../types.js';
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
import type { ResolvedAuditorOptions } from './auditor-options.js';
import type { RuleSelection } from './rule-selection.js';

type CheckOptions = Pick<ResolvedAuditorOptions, 'externalLinks' | 'onExternalLinks' | 'signal'>;
type CheckRun = Pick<AuditRun, 'urls' | 'images' | 'phases' | 'externalLinks'>;

/**
 * Link checks started at a time. The run's request limits, far below this,
 * decide how many are in flight; the rest of a large site's uncrawled links
 * wait as strings, not as requests, and in the same order. High enough that
 * one slow host of several does not hold the others up.
 */
const LINKS_IN_HAND = 200;

/** Ask the external links and the images of a page audited alone */
export async function askForPage(run: CheckRun, context: AuditContext, rules: RuleSelection, options: CheckOptions): Promise<void> {
  await Promise.all([
    askExternalLinks(run.urls, [context], false, rules, options).then((report) => {
      run.externalLinks = report;
    }),
    run.images.ask(run.urls, [context], false),
  ]);
}

/**
 * Ask what the rules need to know about the links and images of a crawl's
 * pages. The site's link checks, the external ones and the images run side by
 * side, in the site's request pool and the external one, before any rule that
 * reads their answers. A crawl asked for images on other hosts while it
 * fetched pages.
 */
export async function askForCrawl(run: CheckRun, audited: AuditContext[], rules: RuleSelection, options: CheckOptions): Promise<void> {
  await Promise.all([
    run.phases.time('ownLinkChecks', () => askOwnLinks(run.urls, audited, rules, options.signal)),
    audited.some((context) => !context.externalLinks)
      ? run.phases.time('externalChecks', async () => {
          run.externalLinks = await askExternalLinks(run.urls, audited, true, rules, options);
        })
      : undefined,
    audited.some((context) => !context.imageCheck)
      ? run.phases.time('imageChecks', () => run.images.ask(run.urls, audited, true), { ms: 0, requests: run.images.earlyRequests.requests })
      : undefined,
  ]);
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
  options: Pick<ResolvedAuditorOptions, 'externalLinks' | 'onExternalLinks'>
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
  const check = await checkExternalLinks(urls!, contexts, { maxUrls, budgetMs }, options.onExternalLinks);
  for (const context of contexts) context.externalLinks = check;
  // The run's list of broken targets is `links-external-valid`'s finding
  return listsBroken ? externalLinksExtras(check) : undefined;
}

/**
 * Ask the status of every internal link target on `contexts` once, before
 * scoring and in the site's own request pool: the answers
 * `links-broken-internal` reads. A target the crawl already fetched or
 * checked is read from what it answered then, as the rule does, so it is
 * not asked. Skipped when the rule will not run.
 */
async function askOwnLinks(
  urls: UrlService | undefined,
  contexts: AuditContext[],
  rules: RuleSelection,
  signal: AbortSignal | undefined
): Promise<void> {
  if (!rules.willRun('links-broken-internal')) return;
  const targets = new Set<string>();
  for (const context of contexts) {
    for (const href of internalLinkTargets(context.links, finalUrlOf(context))) {
      if (observedFinalStatus(context.site, href) === undefined) targets.add(href);
    }
  }
  const waiting = targets.values();
  const worker = async () => {
    for (const href of waiting) {
      await urls!.status(href).catch((error) => {
        // An unanswered check is the rule's to read; a cancelled run stops
        rethrowIfAborted(error, signal);
      });
    }
  };
  await Promise.all(Array.from({ length: Math.min(LINKS_IN_HAND, targets.size) }, worker));
}
