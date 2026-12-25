import type { AuditContext } from '../../types.js';

/**
 * The URLs a page writes for its own site, as written: the page's requested
 * URL and its internal link targets, with any fragment dropped and each one
 * once, in page order.
 *
 * A crawl requests normalised URLs (tracking parameters dropped, parameters
 * sorted), so the URL a crawled page was fetched under has lost what the
 * URL rules look for. The hrefs on the page still say what the site wrote:
 * each one is judged on the page that wrote it.
 */
export function writtenSiteUrls(context: Pick<AuditContext, 'url' | 'links'>): { own: string; linked: string[] } {
  const seen = new Set<string>([withoutFragment(context.url)]);
  const linked: string[] = [];
  for (const link of context.links ?? []) {
    if (!link.isInternal) continue;
    const href = withoutFragment(link.href);
    if (seen.has(href)) continue;
    seen.add(href);
    linked.push(href);
  }
  return { own: context.url, linked };
}

function withoutFragment(url: string): string {
  const hash = url.indexOf('#');
  return hash === -1 ? url : url.slice(0, hash);
}
