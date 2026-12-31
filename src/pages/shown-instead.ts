import type { AuditContext } from '../types.js';
import { baseUrlOf, finalUrlOf } from '../crawler/url-filter.js';
import { isHomepageUrl } from '../rules/content/page-kind.js';
import { PAGE_WORDS, pageNumberInUrl, readCanonical, staysOutOfSearch } from './indexability.js';

type Page = Pick<AuditContext, '$' | 'headers' | 'url' | 'finalUrl' | 'baseUrl' | 'staging'>;

/** A path as two spellings of one address share it: no closing or doubled slash, no index file or `.html`, one case, not percent-encoded */
function pathOf({ pathname }: URL): string {
  let path = pathname;
  try {
    path = decodeURI(pathname.replace(/\+/g, ' '));
  } catch {
    // A stray `%`: the path as it is written
  }
  return path.toLowerCase().replace(/\/{2,}/g, '/').replace(/(?:\/index(?:\.(?:html?|php))?|\.html?)$/, '').replace(/\/+$/, '');
}

/** Which page of a list an address says it is, the first where it says none. `?sayfa=2` and `?seite=2` count, as `/sayfa/2` does */
function pageOfList(url: string): number {
  const own = [...new URL(url).searchParams].find(([name, value]) => PAGE_WORDS.has(name.toLowerCase()) && /^\d+$/.test(value));
  return pageNumberInUrl(url)?.pageNumber ?? (own ? Number(own[1]) : 1);
}

/** The path and its parameters, in one order. An `&` escaped twice in the HTML leaves `amp;` before a name */
const addressKey = (url: URL): string => `${pathOf(url)}?${[...url.searchParams].map(([name, value]) => `${name.replace(/^(?:amp;)+/, '')}=${value}`).sort().join('&')}`;

/**
 * The address a page's canonical names, where that is another page: a search
 * engine shows that one, so what helps a page there is asked of it, not of this
 * copy. Undefined for a page that names itself, in whatever form of its address
 * or on whatever host, and where the canonical is as likely a mistake of a
 * template: the homepage, the folder the page is in (`/issues` for `/issues/12`),
 * or the first page of the list for a later one. There the page is still judged.
 */
export function canonicalOfAnotherPage(page: Page): string | undefined {
  const canonical = readCanonical({ $: page.$, headers: page.headers, url: page.url, finalUrl: page.finalUrl, baseUrl: baseUrlOf(page) });
  if (!canonical || !/^https?:/i.test(canonical) || isHomepageUrl(canonical)) return undefined;
  const here = finalUrlOf(page);
  const target = new URL(canonical);
  if ([page.url, here].some((own) => addressKey(new URL(own)) === addressKey(target) || pathOf(new URL(own)).startsWith(`${pathOf(target)}/`))) return undefined;
  if (pageOfList(here) > 1 && pageOfList(canonical) === 1) return undefined;
  return canonical;
}

/**
 * Why no search result shows this page, as a message says it, or undefined:
 * it is noindex, or its canonical names another page. A staging site is
 * noindex until it opens (see `staysOutOfSearch`).
 */
export function whyNotInSearch(page: Page): string | undefined {
  if (staysOutOfSearch(page)) return 'the page is noindex';
  const canonical = canonicalOfAnotherPage(page);
  return canonical && `its canonical names another page, ${canonical}`;
}
