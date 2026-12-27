/**
 * What an audit says about a URL that only redirects.
 *
 * A fetch follows redirects, so the document a crawl holds for such a URL is
 * the page's it leads to. When the crawl has that page too, judging the
 * document under both addresses reported every finding of it twice, in every
 * count and in the score. So the redirect rules run on the URL, and the page
 * it ends on is judged once, under its own address. What else is wrong with
 * the redirect is said where it can be fixed: links to the URL on the pages
 * that carry them, and its place in the sitemap by the sitemap rules.
 *
 * A page the crawl never fetched under its own address (over the page limit,
 * excluded, not linked) keeps its findings: one of the URLs that lead to it
 * stands in for it and is judged by every rule (see `site/redirect-aliases.ts`).
 */
import type { AuditContext } from '../types.js';
import { redirectsTo } from '../site/redirect-aliases.js';

/** The rules that judge the redirect itself: its status codes, its chain, where it ends */
export const REDIRECT_RULES: ReadonlySet<string> = new Set(['redirect-broken', 'redirect-loop', 'redirect-type']);

/** Whether the URL redirects to a page that another record of the crawl speaks for */
export function onlyRedirects({ url, site }: Pick<AuditContext, 'url' | 'site'>): boolean {
  return site?.redirectTargetByUrl?.has(site.normalize(url)) === true && redirectsTo(site, url) !== undefined;
}
