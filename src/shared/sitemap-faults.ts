/**
 * The sitemaps a site names and search engines get nothing from: not there, or
 * there and not readable. The rules keep them in their details, and the list of
 * blockers names them from a live and a stored audit alike.
 */

/** A sitemap that robots.txt or a sitemap index names and that is not there */
export interface MissingSitemap {
  url: string;
  /** What the address answered, when a server did */
  statusCode?: number;
  /** A web page answers there with 200 */
  html?: true;
  /** Named by a sitemap index, not by robots.txt */
  fromIndex?: true;
}

/** A sitemap that is there and cannot be read */
export interface BrokenSitemap {
  url: string;
  problem: string;
}

export const CUT_OFF = 'it breaks off, with no closing tag at its end';
export const WEB_PAGE = 'a web page answers there';
export const NO_SITEMAP = 'it is neither XML with a <urlset> or <sitemapindex>, nor a list of addresses';
/** Google's Sitemaps report has an error for it: an index may list sitemaps only (https://support.google.com/webmasters/answer/7451001) */
export const NESTED_INDEX = 'it is a sitemap index that another index lists, and Google reads only sitemaps from an index';
export const DAMAGED_GZIP = 'its gzip file cannot be unpacked';

/** How many a sentence names before it counts the rest */
const NAMED = 3;

function listed(items: readonly string[]): string {
  const rest = items.length - NAMED;
  return items.slice(0, NAMED).join(', ') + (rest > 0 ? ` and ${rest} more` : '');
}

export function missingSitemapsMessage(missing: readonly MissingSitemap[]): string {
  const say = (who: string, some: readonly MissingSitemap[]) => {
    const names = listed(some.map(({ url, statusCode, html }) => url + (html ? ` (${WEB_PAGE})` : statusCode ? ` (HTTP ${statusCode})` : '')));
    return some.length === 0 ? [] : [`${who} names ${some.length === 1 ? 'a sitemap that is' : `${some.length} sitemaps that are`} not served: ${names}`];
  };
  return [...say('robots.txt', missing.filter((one) => !one.fromIndex)), ...say('A sitemap index', missing.filter((one) => one.fromIndex))].join('. ');
}

/** Sitemaps a server refused this audit. It may answer a search engine, so they are neither missing nor broken */
export function refusedSitemapsMessage(refused: readonly MissingSitemap[]): string {
  const names = listed(refused.map(({ url, statusCode }) => `${url} (HTTP ${statusCode})`));
  return `Not checked: ${refused.length === 1 ? 'a sitemap' : `${refused.length} sitemaps`} that a sitemap index names could not be read: ${names}`;
}

export function brokenSitemapsMessage(broken: readonly BrokenSitemap[]): string {
  const [first] = broken;
  if (first && broken.length === 1) return `The sitemap ${first.url} cannot be read: ${first.problem}`;
  return `${broken.length} sitemaps cannot be read: ${listed(broken.map(({ url, problem }) => `${url} (${problem})`))}`;
}

/** Whether a sitemap's XML ends before its root element does: no parser takes it */
export function isCutOff(xml: string): boolean {
  const root = xml.match(/<(urlset|sitemapindex)(?:\s[^>]*)?(>|$)/i);
  if (!root) return false;
  return !root[0].endsWith('/>') && !new RegExp(`</${root[1]}\\s*>`, 'i').test(xml);
}
