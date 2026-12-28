/**
 * One address under http and under https.
 *
 * A sitemap that lists `http://` addresses of a site served on https still
 * lists its pages. The checks that hold the sitemap against the crawl compare
 * addresses through here, so the wrong scheme is one finding
 * (crawl-sitemap-domain) and not one for every page. It is for comparing
 * only: what the crawl requests is never rewritten.
 */
import type { SiteContext } from '../types.js';

/** The same address under the other scheme; undefined for a port that is not the scheme's own */
function otherScheme(url: string): string | undefined {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return undefined;
  }
  if (parsed.port !== '') return undefined;
  if (parsed.protocol === 'http:') return `https:${url.slice(url.indexOf(':') + 1)}`;
  if (parsed.protocol === 'https:') return `http:${url.slice(url.indexOf(':') + 1)}`;
  return undefined;
}

/** What http and https forms of one address share: the https form. Another port is another address */
export function ignoringScheme(url: string): string {
  return /^http:/i.test(url) ? (otherScheme(url) ?? url) : url;
}

/** The key the crawl keeps a sitemap URL's page under, whichever of the two schemes the sitemap writes */
export function crawledKeyOf(site: SiteContext, url: string): string {
  const key = site.normalize(url);
  if (!site.pages || site.pages.has(key)) return key;
  const other = otherScheme(key);
  return other !== undefined && site.pages.has(other) ? other : key;
}

/** Whether a sitemap lists a page under one of its addresses, in either scheme */
export function listsPage(sitemapUrls: string[], addresses: string[]): boolean {
  const own = new Set(addresses.map(ignoringScheme));
  return sitemapUrls.some((listed) => own.has(ignoringScheme(listed)));
}
