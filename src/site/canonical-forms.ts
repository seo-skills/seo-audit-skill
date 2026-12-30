/**
 * The other addresses of a crawl that name a page as their canonical, told
 * apart: forms of that page, and pages of their own with a canonical that is
 * likely wrong.
 */
import type { SiteContext, SitePageInfo } from '../types.js';
import { oncePerCrawl, pageOutcome, textKey } from './groups.js';
import { addressesOf, landingKey, redirectsTo } from './redirect-aliases.js';

/** Page → the records of the crawled pages whose canonical names it, itself aside */
const namedBy = oncePerCrawl((site) => {
  const named = new Map<string, string[]>();
  for (const [url, info] of site.pages ?? []) {
    if (!info.canonical || pageOutcome(info) !== 'ok' || redirectsTo(site, url) !== undefined) continue;
    const canonical = landingKey(site, info.canonical);
    if (canonical === landingKey(site, url)) continue;
    const pages = named.get(canonical);
    if (pages) pages.push(url);
    else named.set(canonical, [url]);
  }
  return named;
});

function withoutQuery(url: string): string {
  const query = url.indexOf('?');
  return query === -1 ? url : url.slice(0, query);
}

/** The same content, or the same path under the same title: `/form?ref=menu` and `/form` */
function isFormOf([url, info]: [string, SitePageInfo], [pageUrl, page]: [string, SitePageInfo]): boolean {
  if (info.contentHash !== undefined && info.contentHash === page.contentHash) return true;
  if (info.mainHash !== undefined && info.mainHash === page.mainHash) return true;
  return withoutQuery(url) === withoutQuery(pageUrl) && textKey(info.title) === textKey(page.title);
}

/**
 * The crawled pages that name a page as their canonical.
 *
 * @param key - The page's own key
 * @returns `forms` are that page under another address; `others` differ from
 *          it in address and content, so their canonical may be a mistake
 */
export function formsNaming(site: SiteContext, key: string): { forms: string[]; others: string[] } {
  const forms: string[] = [];
  const others: string[] = [];
  // A page the crawl has only under a URL that redirects to it is that record
  const page = addressesOf(site, key).map((address) => site.pages?.get(address)).find((info) => info !== undefined);
  for (const url of namedBy(site).get(key) ?? []) {
    const info = site.pages?.get(url);
    (page && info && isFormOf([url, info], [key, page]) ? forms : others).push(url);
  }
  return { forms, others };
}
