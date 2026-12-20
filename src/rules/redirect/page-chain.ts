import type { AuditContext, RedirectChainEntry } from '../../types.js';

/**
 * The page's redirect chain as its redirect rules judge it.
 *
 * In a crawl, leading hops between two forms of the same page key (`/a`
 * answering 301 to `/a/`) are dropped: which form the crawl fetched first is
 * the crawler's choice among the forms pages linked, not something the page
 * did, and judging it made the verdict depend on discovery order. The links
 * that use the redirecting form are reported on the pages that carry them.
 * `context.finalUrl` still records where the page ended. A single-page audit
 * keeps every hop: the URL was the one asked for. So does a crawl's start
 * page, requested in the form it was given.
 */
export function pageRedirectChain(context: Pick<AuditContext, 'redirectChain' | 'site'>): RedirectChainEntry[] | undefined {
  const chain = context.redirectChain;
  const site = context.site;
  if (!chain || !site || chain.length === 0 || site.normalize(chain[0].url) === site.entryUrl) return chain;
  let start = 0;
  while (start < chain.length - 1 && site.normalize(chain[start].url) === site.normalize(chain[start + 1].url)) start++;
  return start === 0 ? chain : chain.slice(start);
}
