/**
 * One address under http and under https.
 *
 * A sitemap that lists `http://` addresses of a site served on https still
 * lists its pages. The checks that hold the sitemap against the crawl compare
 * addresses through here, so the wrong scheme is one finding
 * (crawl-sitemap-domain) and not one for every page. The crawl asks for such
 * a URL under the scheme it reads the host on, as `atOrigin` writes it.
 */
import type { SiteContext, UrlObservation } from '../types.js';

/** The same address under the other scheme; undefined for a port that is not the scheme's own */
export function otherScheme(url: string): string | undefined {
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

/** What the status check of a sitemap URL answered, and the address it was asked at: the crawl's scheme, whichever the sitemap writes */
export function sitemapCheckOf(site: SiteContext, url: string): { asked: string; answer: UrlObservation } | undefined {
  for (const asked of [url, otherScheme(url)]) {
    const answer = asked === undefined ? undefined : site.sitemapStatusByUrl?.get(asked);
    if (answer) return { asked: asked!, answer };
  }
  return undefined;
}

/** A URL of this origin's host written with the other scheme, as the origin has it; any other URL as it is */
export function atOrigin(url: string, origin: string | null | undefined): string {
  if (!origin || !URL.canParse(url) || new URL(url).origin === origin) return url;
  const other = otherScheme(url);
  return other !== undefined && new URL(other).origin === origin ? other : url;
}

/** Whether a sitemap lists a page under one of its addresses, in either scheme */
export function listsPage(sitemapUrls: string[], addresses: string[]): boolean {
  const own = new Set(addresses.map(ignoringScheme));
  return sitemapUrls.some((listed) => own.has(ignoringScheme(listed)));
}
