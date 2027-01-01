/**
 * What a finished crawl's result says beside its category scores: what the
 * crawl covered, and the metrics that change no score.
 */
import type { FilesNotAsked } from '../site/file-words.js';
import type { AuditCoverage, AuditResult } from '../types.js';
import type { CrawledPage } from '../crawler/index.js';
import type { CrawlReport } from '../crawler/crawl-types.js';
import { stripUserinfo } from '../crawler/url-filter.js';
import { onlyRedirects } from '../pages/redirect-pages.js';
import { renderCoverage } from '../render/time-limit.js';
import { addressOf } from '../site/groups.js';
import { computeLinkScores, linkScoreSummary } from '../site/link-score.js';
import { summarizeResources } from '../site/resources.js';
import type { AuditRun } from './audit-run.js';
import { answerCounts, robotsCoverage, sitemapCoverage, sitemapLimits, unreadSitemaps } from './coverage-counts.js';
import type { CrawledSite } from './site-crawl.js';

/** How many hosts of the domain left out of a crawl its coverage lists */
const OUT_OF_SCOPE_SAMPLE = 20;

/** The URLs that are pages of their own, a redirect to another page left out */
function splitRedirects(onSite: CrawledPage[], site: CrawledSite['site']): { redirectedPages: CrawledPage[]; judged: CrawledPage[] } {
  const redirectedPages = onSite.filter((page) => !page.error && !page.redirectLoop && onlyRedirects({ url: page.url, site }));
  const asRedirect = new Set(redirectedPages);
  const judged = onSite.filter((page) => !asRedirect.has(page));
  return { redirectedPages, judged };
}

/**
 * How much of the site the crawl covered
 *
 * @param onSite - The crawled URLs that are the site's own, files left out
 */
export function crawlCoverage(
  { crawledPages, robots, site, sitemapData, hostSites }: CrawledSite,
  onSite: CrawledPage[],
  report: CrawlReport,
  { maxPages, sitemapCap, shellPages, fileGaps = {} }: { maxPages: number; sitemapCap: number; shellPages: number; fileGaps?: FileGaps }
) {
  const failed = onSite.filter((page) => page.error && !page.rateLimited).length;
  const finalUrls: Record<string, string> = {};
  for (const page of crawledPages) {
    const served = page.context?.finalUrl;
    if (served !== undefined && !page.redirectLoop) finalUrls[stripUserinfo(page.url)] = stripUserinfo(served);
  }
  const { redirectedPages, judged } = splitRedirects(onSite, site);
  const redirectsJudged = answerCounts(judged).redirected ?? 0;
  const sitemaps = hostSites ? [...hostSites.values()].map((host) => host.sitemap) : [sitemapData];
  return {
    pages: onSite.map((p) => stripUserinfo(p.url)),
    detail: 'per-page' as const,
    attempted: onSite.length + report.notFetched.length,
    // A loop was fetched and has no page: attempted, not measured
    measured: onSite.filter((page) => !page.error && !page.redirectLoop).length,
    rateLimited: report.rateLimitedPages.length,
    failed,
    notFetched: report.notFetched.length,
    ...answerCounts(onSite),
    ...(redirectedPages.length > 0 && { redirectedPages: redirectedPages.map((page) => stripUserinfo(page.url)) }),
    ...(redirectsJudged > 0 && { redirectsJudged }),
    ...((report.pastLimit ?? 0) > 0 && { pageLimit: { limit: maxPages, notCrawled: report.pastLimit! } }),
    ...((report.loops ?? 0) > 0 && { loops: report.loops }),
    ...((report.offHost ?? 0) > 0 && { offHost: report.offHost, offHostSample: report.offHostSample ?? [] }),
    ...((report.notHtml ?? 0) > 0 && { notHtml: report.notHtml, notHtmlSample: report.notHtmlSample ?? [] }),
    ...fileCoverage(fileGaps),
    ...((report.robotsBlocked ?? 0) > 0 && {
      robotsBlocked: report.robotsBlocked,
      robotsBlockedSample: report.robotsBlockedSample ?? [],
    }),
    ...robotsCoverage(robots),
    ...unreadSitemaps(sitemaps),
    ...sitemapLimits(sitemaps),
    ...(shellPages > 0 && { shellPages }),
    ...renderCoverage(judged.map((page) => page.context)),
    ...(Object.keys(finalUrls).length > 0 && { finalUrls }),
    ...((report.formChecksEligible ?? 0) > 0 && {
      formChecks: report.formChecks ?? 0,
      formChecksEligible: report.formChecksEligible,
    }),
    ...sitemapCoverage(hostSites ? [...hostSites.values()].map((host) => host.site) : [site], sitemapCap),
    ...((report.sitemapPages ?? 0) > 0 && { sitemapPages: report.sitemapPages }),
    ...(report.hosts && { hosts: report.hosts }),
    ...((report.outOfScope?.length ?? 0) > 0 && {
      outOfScopeHosts: report.outOfScope!.length,
      outOfScope: report.outOfScope!.slice(0, OUT_OF_SCOPE_SAMPLE),
    }),
  } satisfies AuditCoverage;
}

/** The metrics of a crawl's result: link scores, external links, custom checks, resources and how the crawl went */
export function crawlExtras(
  { site, landing }: CrawledSite,
  onSite: CrawledPage[],
  report: CrawlReport,
  run: Pick<AuditRun, 'startedAt' | 'externalLinks' | 'custom' | 'phases' | 'urls'>
): NonNullable<AuditResult['extras']> {
  const { judged } = splitRedirects(onSite, site);
  // A metric, not a rule: shown in reports, changes no score
  const linkScores = computeLinkScores(site);
  const resources = summarizeResources(
    judged.map((page) => ({ url: stripUserinfo(page.url), ledger: page.context?.resourceLedger, assets: page.context?.assets })),
    { now: run.startedAt }
  );
  const givenUpHosts = run.urls?.givenUpHosts().filter((host) => host.notAsked > 0) ?? [];
  return {
    ...(linkScores.size > 0 && {
      linkScores: Object.fromEntries([...linkScores].map(([key, score]) => [addressOf(site, key), score])),
      linkScoreSummary: linkScoreSummary(site, linkScores),
    }),
    ...(run.externalLinks && { externalLinks: run.externalLinks }),
    ...(!run.custom.empty && { custom: run.custom.results() }),
    ...(resources && { resources }),
    crawl: {
      rateLimitedPages: report.rateLimitedPages.length,
      rateLimitedHosts: report.rateLimitedHosts,
      notFetched: report.notFetched.length,
      abandonedHosts: report.abandonedHosts,
      ...(givenUpHosts.length > 0 && { givenUpHosts }),
      stoppedByDeadline: report.stoppedByDeadline,
      stoppedByMemory: report.stoppedByMemory === true,
      crawlDelayApplied: report.crawlDelay,
      ...(landing?.warning && { startUrlWarning: landing.warning }),
      phases: run.phases.readings(),
    },
  };
}

/** Files of the pages a crawl did not ask for, and those a render could not list */
export type FileGaps = Partial<FilesNotAsked> & { notListed?: number };

function fileCoverage({ pastLimit = 0, outOfTime = 0, hostStopped = 0, notListed = 0 }: FileGaps): Pick<AuditCoverage, 'filesNotAsked' | 'filesHostStopped' | 'filesNotListed'> {
  const filesNotAsked = pastLimit + outOfTime + hostStopped;
  return { ...(filesNotAsked > 0 && { filesNotAsked }), ...(hostStopped > 0 && { filesHostStopped: hostStopped }), ...(notListed > 0 && { filesNotListed: notListed }) };
}
