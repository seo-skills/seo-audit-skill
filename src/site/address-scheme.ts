/**
 * One address under http and under https, and on the site's host with and
 * without `www.`.
 *
 * A sitemap that lists `http://` addresses of a site served on https, or
 * `example.com` for a site on `www.example.com`, still lists its pages. The
 * checks that hold the sitemap against the crawl compare addresses through
 * here, so the wrong form is one finding (crawl-sitemap-domain) and not one
 * for every page. The crawl asks for an address in the other scheme under the
 * scheme it reads the host on, as `atOrigin` writes it.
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

/** An address up to the end of its host, when it names no port and no user */
const PLAIN_HOST = /^(https?:\/\/)([^/?#:@]+)(?=[/?#]|$)/i;

/** An address of the site: any of its pages, or its origin */
export const homeOf = (site: SiteContext): string => site.origin ?? site.entryUrl;

/**
 * An address on the `www.` twin of the site's own host, written on that host;
 * any other as it is. Only the site's host has a twin here: `www.blog.example.com`
 * beside a site on `example.com` is another host.
 *
 * @param home - An address of the site
 */
export function onOwnHost(url: string, home: string): string {
  const host = PLAIN_HOST.exec(url)?.[2].toLowerCase();
  const own = PLAIN_HOST.exec(home)?.[2].toLowerCase();
  if (host === undefined || own === undefined || (host !== `www.${own}` && own !== `www.${host}`)) return url;
  return url.replace(PLAIN_HOST, (_, scheme: string) => scheme + own);
}

/** What the forms of one address of the site share: https, on the site's own host */
export function siteAddress(url: string, home: string): string {
  return ignoringScheme(onOwnHost(url, home));
}

/** The key the crawl keeps a sitemap URL's page under, whichever scheme and form of the site's host the sitemap writes */
export function crawledKeyOf(site: SiteContext, url: string): string {
  const key = site.normalize(url);
  if (!site.pages || site.pages.has(key)) return key;
  const own = onOwnHost(key, homeOf(site));
  return [otherScheme(key), own, otherScheme(own)].find((form) => form !== undefined && site.pages!.has(form)) ?? key;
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

/** Whether a sitemap lists a page under one of its addresses, in either scheme and form of its host */
export function listsPage(sitemapUrls: string[], addresses: string[]): boolean {
  return addresses.some((address) => {
    const own = ignoringScheme(address);
    return sitemapUrls.some((listed) => siteAddress(listed, address) === own);
  });
}
