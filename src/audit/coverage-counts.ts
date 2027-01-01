/**
 * The counts of an audit’s `coverage`: how the crawl found pages, what they
 * answered, and what robots.txt and the sitemaps left open.
 */
import type { AuditContext, SiteContext, SitemapFetchResult, AuditCoverage } from '../types.js';
import type { CrawledPage } from '../crawler/index.js';
import { isBotProtection } from '../pages/bot-protection.js';
import { isErrorPage } from '../pages/error-pages.js';
import { isBareShell } from '../pages/script-shell.js';
import { crawledKeyOf } from '../site/address-scheme.js';
import { stripUserinfo } from '../crawler/url-filter.js';
import type { RobotsSnapshot } from '../crawler/robots.js';
import { unansweredSitemaps } from '../crawler/sitemap.js';

/**
 * Mark every sitemap URL as sitemap-discovered on the shared site graph.
 *
 * Lives here rather than in the crawler because the Auditor owns the sitemap
 * fetch; the crawler never sees sitemap data. Marks the source only — sitemap
 * URLs are deliberately NOT queued for crawling, which would blow up crawl
 * scope. Keys go through `site.normalize` so they line up with the crawler's
 * own map keys; a page listed under the other scheme is marked under its own.
 */
export function markSitemapDiscoverySources(
  site: SiteContext,
  sitemap: SitemapFetchResult
): void {
  if (!sitemap.urls.length) return;

  const map = site.discoverySourceByUrl ?? new Map();
  site.discoverySourceByUrl = map;

  for (const url of sitemap.urls) {
    const key = crawledKeyOf(site, url);
    let sources = map.get(key);
    if (!sources) {
      sources = new Set();
      map.set(key, sources);
    }
    sources.add('sitemap');
  }
}

/** The sitemap status checks of a crawl, over every host it covered */
export function sitemapCoverage(
  sites: SiteContext[],
  cap: number
): Pick<AuditCoverage, 'sitemapEligible' | 'sitemapChecked' | 'sitemapCap' | 'sitemapNotChecked'> {
  const checks = sites.flatMap(({ sitemapChecks }) => (sitemapChecks?.enabled ? [sitemapChecks] : []));
  const sum = (field: 'eligible' | 'checked' | 'notChecked') => checks.reduce((total, check) => total + check[field], 0);
  if (sum('eligible') === 0) return {};
  return { sitemapEligible: sum('eligible'), sitemapChecked: sum('checked'), sitemapCap: cap, sitemapNotChecked: sum('notChecked') };
}

/** How many unanswered sitemaps a coverage names */
const SITEMAP_PROBLEMS = 10;

/** The coverage clause for sitemaps that did not answer: the pages only they list are missing from the crawl */
export function unreadSitemaps(sitemaps: SitemapFetchResult[]): Pick<AuditCoverage, 'sitemapProblems'> {
  const problems = sitemaps.flatMap(({ gaps }) => unansweredSitemaps(gaps)).map(({ url, problem }) => ({ url: stripUserinfo(url), problem }));
  return problems.length > 0 ? { sitemapProblems: problems.slice(0, SITEMAP_PROBLEMS) } : {};
}

/** The coverage clause for what this program's own limits left of the sitemaps, which is no problem of theirs */
export function sitemapLimits(sitemaps: SitemapFetchResult[]): Pick<AuditCoverage, 'sitemapsNotRead' | 'sitemapUrlLimit'> {
  const gaps = sitemaps.flatMap((sitemap) => sitemap.gaps ?? []);
  const notRead = new Set(gaps.flatMap((gap) => (gap.kind === 'unread' ? [gap.url] : []))).size;
  const cut = gaps.find((gap) => gap.kind === 'truncated');
  return { ...(notRead > 0 && { sitemapsNotRead: notRead }), ...(cut && { sitemapUrlLimit: cut.limit }) };
}

/** Whether a page was scored without what its body holds: a shell a script fills, in a run that rendered nothing. Asked while the page is open */
export function isUnreadShell(context: AuditContext): boolean {
  return !context.renderProblem && !isErrorPage(context) && !isBotProtection(context) && isBareShell(context);
}

/** How many of the URLs bot protection answered for a coverage names */
const BOT_PROTECTED_SAMPLE = 50;

/** How many measured URLs were redirected to a page, how many answered with an error, and which of those were bot protection's answer; absent when none */
export function answerCounts(
  pages: CrawledPage[]
): Pick<AuditCoverage, 'redirected' | 'errorResponses' | 'errorPages' | 'botProtected' | 'botProtectedSample'> {
  let redirected = 0;
  const errorPages: string[] = [];
  const botProtected: string[] = [];
  for (const { url, error, redirectLoop, context } of pages) {
    if (error || redirectLoop) continue;
    // A protection page may come with 202, which is no error
    if (isBotProtection(context)) botProtected.push(stripUserinfo(url));
    if (isErrorPage(context)) {
      errorPages.push(stripUserinfo(url));
    } else if ((context.redirectChain?.length ?? 0) > 1) redirected++;
  }
  return {
    ...(redirected > 0 && { redirected }),
    ...(errorPages.length > 0 && { errorResponses: errorPages.length, errorPages }),
    ...(botProtected.length > 0 && { botProtected: botProtected.length, botProtectedSample: botProtected.slice(0, BOT_PROTECTED_SAMPLE) }),
  };
}

/**
 * The coverage clause for a robots.txt that could not be read: the crawl went
 * ahead as if there were none, and the robots checks are not measured
 */
export function robotsCoverage(robots: RobotsSnapshot | undefined): Pick<AuditCoverage, 'robotsTxtProblem'> {
  if (robots?.outcome !== 'error') return {};
  return { robotsTxtProblem: { url: stripUserinfo(robots.url), problem: robots.problem ?? `HTTP ${robots.status}` } };
}
