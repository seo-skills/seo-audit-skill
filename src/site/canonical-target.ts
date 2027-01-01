/**
 * What the crawl knows of the page a canonical names: where its address leads,
 * whether a search engine could show it at all, and whether the whole site
 * names that one page.
 */
import { judgeRobotsTargets, TARGET_AGENT } from '../crawler/robots.js';
import { isHomepageUrl } from '../rules/content/page-kind.js';
import { verdictFor } from '../net/url-service.js';
import { saysNoindexInHeader } from '../pages/indexability.js';
import type { AuditContext, SiteContext } from '../types.js';
import { oncePerCrawl, pageOutcome, pageStatus, refusedToCrawl } from './groups.js';
import { canonicalLanding, landingKey, redirectsTo } from './redirect-aliases.js';

type Page = Parameters<typeof judgeRobotsTargets>[0] & Pick<AuditContext, 'site' | 'staging'>;

/**
 * Whether no search result can show the page a canonical names: it answers
 * with an error, its host does not exist, its redirects run in a loop, or it
 * is noindex or closed by robots.txt; the same of the address its redirects
 * end at. False for a page the run learned nothing of, and for one whose
 * server turned the crawl down (401, 403, 429, bot protection).
 */
export function isLostTarget(page: Page, canonical: string): boolean {
  const { site } = page;
  if (!site?.pages) return false;
  const end = canonicalLanding(site, canonical);
  const info = site.pages.get(end);
  const answer = info ? undefined : site.canonicalAnswers?.get(landingKey(site, canonical));
  if (info?.redirectLoop || answer?.failure === 'dns') return true;
  if (info && refusedToCrawl(info)) return false;
  // A page fetch that ends in an error is one; a bare request may be refused for what it is (405)
  if (info ? (pageStatus(info) ?? 0) >= 400 : answer && verdictFor(answer.status) === 'broken') return true;
  // A staging site is closed until it opens, and its targets with it
  if (page.staging) return false;
  if (info?.noindex || info?.disallowed || saysNoindexInHeader(answer?.xRobotsTag)) return true;
  const robots = judgeRobotsTargets(page, [canonical, end], TARGET_AGENT);
  return robots.kind === 'judged' && robots.blocked.length > 0;
}

/**
 * The key of the page that every page of the crawl names as its canonical, the
 * homepage among them: a template writes one address on all of them, and none
 * is a copy of it. Undefined where a page names another or none, or the
 * homepage was not read: a crawl may hold no more than the variants of one
 * product, which name it with good reason.
 */
export const canonicalOfWholeSite = oncePerCrawl((site: SiteContext): string | undefined => {
  let named: string | undefined;
  let fromHome = false;
  let fromOthers = false;
  for (const [key, info] of site.pages ?? []) {
    if (pageOutcome(info) !== 'ok' || refusedToCrawl(info) || info.notHtml || redirectsTo(site, key) !== undefined) continue;
    if (!info.canonical) return undefined;
    const target = canonicalLanding(site, info.canonical);
    if (named !== undefined && named !== target) return undefined;
    named = target;
    if (isHomepageUrl(key)) fromHome = true;
    else if (landingKey(site, key) !== target) fromOthers = true;
  }
  return fromHome && fromOthers ? named : undefined;
});
