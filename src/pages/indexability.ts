/**
 * Can search engines index this page, and which URL does it say it is?
 *
 * One classifier for every part of the engine that asks: the score caps, the
 * crawl's per-page records and the cross-page checks built on them. Two
 * readers with different scoping is how a page can be excluded by one
 * subsystem and flagged by another.
 */

import type { CheerioAPI } from 'cheerio';
import { parseRobotsDirectives } from '../rules/core/robots-meta.js';

/** What the classifier needs from a page */
export interface IndexabilityInput {
  $: CheerioAPI;
  headers: Record<string, string>;
  /** The requested URL */
  url: string;
  /** Where the page was served from, after redirects (see `finalUrlOf`) */
  finalUrl?: string;
  /** What the HTML's relative references resolve against (see `baseUrlOf`) */
  baseUrl?: string;
}

/**
 * Directives written `name: value`. Inside an X-Robots-Tag they look like a
 * user-agent prefix and must not be read as one.
 */
const VALUED_DIRECTIVES = new Set(['max-snippet', 'max-image-preview', 'max-video-preview', 'unavailable_after']);

/** The parts of an X-Robots-Tag header value that speak to Google: the unprefixed segments and those after `googlebot:` */
function googleHeaderSegments(header: string | undefined): string[] {
  const applicable: string[] = [];
  let agent: string | null = null; // null: the directive applies to every crawler
  for (const segment of (header ?? '').split(',')) {
    let directive = segment;
    const prefixed = /^\s*([a-z][a-z0-9_-]*)\s*:(.*)$/i.exec(segment);
    if (prefixed && !VALUED_DIRECTIVES.has(prefixed[1].toLowerCase())) {
      agent = prefixed[1].toLowerCase();
      directive = prefixed[2];
    }
    if (agent === null || agent === 'googlebot') applicable.push(directive);
  }
  return applicable;
}

/**
 * The robots directives Google follows for this page.
 *
 * Reads the `robots` and `googlebot` meta tags, every one of them, and the
 * X-Robots-Tag header. A header segment prefixed with a crawler name applies to
 * that crawler, and so do the segments after it: in `bingbot: nofollow, noindex`
 * both directives are Bing's. Only unprefixed and `googlebot:` directives count.
 */
export function googleRobotsDirectives(page: Pick<IndexabilityInput, '$' | 'headers'>): string[] {
  return googleRobotsText(page).flatMap(({ text }) => parseRobotsDirectives(text));
}

/**
 * The directives an X-Robots-Tag header value gives Google, read as
 * `googleRobotsDirectives` reads them. For a response whose body was never read.
 */
export function googleHeaderDirectives(header: string | undefined): string[] {
  return googleHeaderSegments(header).flatMap(parseRobotsDirectives);
}

/** Robots directives as one place wrote them */
export interface RobotsText {
  source: 'meta' | 'header';
  /** The tag's name, for a message */
  tag?: 'robots' | 'googlebot';
  text: string;
}

/**
 * The raw directive text Google reads, unsplit: each `robots` and `googlebot`
 * meta content, and the Google-scoped parts of X-Robots-Tag joined by commas.
 *
 * For directives whose value can hold a comma (an `unavailable_after` date
 * such as `Fri, 25 Jun 2026 15:00:00 PST`), which `googleRobotsDirectives`
 * would cut in two, and for a rule that names the place.
 */
export function googleRobotsText({ $, headers }: Pick<IndexabilityInput, '$' | 'headers'>): RobotsText[] {
  const out: RobotsText[] = [];
  $('meta[name="robots" i], meta[name="googlebot" i]').each((_, el) => {
    const tag = ($(el).attr('name') ?? '').toLowerCase() === 'googlebot' ? 'googlebot' : 'robots';
    out.push({ source: 'meta', tag, text: $(el).attr('content') ?? '' });
  });

  const text = googleHeaderSegments(headers['x-robots-tag']).join(',');
  if (text.replaceAll(',', '').trim()) out.push({ source: 'header', text });
  return out;
}

/** What `noindex` is written as: `none` is `noindex, nofollow` in one word */
const saysNoindex = (directives: string[]): boolean => directives.includes('noindex') || directives.includes('none');

/** The places that tell Google not to index the page, each once, as a finding names them; empty when none does */
export function noindexSources(page: Pick<IndexabilityInput, '$' | 'headers'>): string[] {
  const places = googleRobotsText(page)
    .filter(({ text }) => saysNoindex(parseRobotsDirectives(text)))
    .map(({ tag }) => (tag === undefined ? 'X-Robots-Tag header' : `meta[name="${tag}" i]`));
  return [...new Set(places)];
}

/** The same of a response whose body was not read, by its X-Robots-Tag alone */
export const saysNoindexInHeader = (header: string | undefined): boolean => saysNoindex(googleHeaderDirectives(header));

/** Whether Google is told not to index the page */
export function isNoindex(page: Pick<IndexabilityInput, '$' | 'headers'>): boolean {
  return saysNoindex(googleRobotsDirectives(page));
}

/**
 * Whether the page asks to stay out of search, so what would help it rank or
 * look good there does not apply to it. A staging site is noindex until it
 * opens, and is judged as it will be then.
 */
export function staysOutOfSearch(page: Pick<IndexabilityInput, '$' | 'headers'> & { staging?: boolean }): boolean {
  return page.staging !== true && isNoindex(page);
}

/** Whether Google is told not to follow the page's links */
export function isNofollow(page: Pick<IndexabilityInput, '$' | 'headers'>): boolean {
  const tokens = googleRobotsDirectives(page);
  return tokens.includes('nofollow') || tokens.includes('none');
}

/** One link of an HTTP `Link` header */
export interface HeaderLink {
  /** The target between the angle brackets, as written */
  target: string;
  /** Its parameters by lower-cased name, unquoted; the first of a repeated name */
  params: Record<string, string>;
}

/**
 * The links of an HTTP `Link` header (RFC 8288):
 * `<https://example.com/a>; rel="canonical"`. Several links may share one
 * header, separated by commas outside the angle brackets.
 */
export function linkHeaderLinks(header: string | undefined): HeaderLink[] {
  if (!header) return [];
  const links: HeaderLink[] = [];
  for (const part of header.split(/,(?=\s*<)/)) {
    const match = /^\s*<([^>]*)>\s*(.*)$/.exec(part);
    if (!match) continue;
    const params: Record<string, string> = {};
    for (const param of match[2].matchAll(/(?:^|;)\s*([^\s=;]+)\s*(?:=\s*(?:"([^"]*)"?|([^;]*)))?/g)) {
      const name = param[1].toLowerCase();
      if (!(name in params)) params[name] = (param[2] ?? param[3] ?? '').trim();
    }
    links.push({ target: match[1], params });
  }
  return links;
}

/** The canonical URL from an HTTP `Link` header, resolved, or undefined */
export function canonicalFromLinkHeader(header: string | undefined, base: string): string | undefined {
  for (const link of linkHeaderLinks(header)) {
    if (!(link.params['rel'] ?? '').toLowerCase().split(/\s+/).includes('canonical')) continue;
    try {
      return new URL(link.target, base).href;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/**
 * The page's declared canonical: the `<link rel="canonical">` element first,
 * then the HTTP `Link` header.
 *
 * @returns The resolved URL; null when a canonical was declared but its href
 *          cannot be resolved; undefined when none was declared
 */
export function readCanonical({ $, headers, url, finalUrl, baseUrl }: IndexabilityInput): string | null | undefined {
  // The element resolves against the document's base URL; the header,
  // which is not part of the document, against the URL that served it
  const href = $('link[rel="canonical"]').first().attr('href');
  if (href !== undefined) {
    try {
      return new URL(href, baseUrl ?? finalUrl ?? url).href;
    } catch {
      return null;
    }
  }
  return canonicalFromLinkHeader(headers['link'], finalUrl ?? url);
}

// ─── Pagination ─────────────────────────────────────────────────────────────

/**
 * Query parameters that number a page of a list, in the order they are read.
 * `items` counts entries, not pages: `?offset=0` is the first page.
 */
const PAGE_PARAMS: Array<{ name: string; items?: boolean }> = [
  { name: 'page' },
  { name: 'p' },
  { name: 'pg' },
  { name: 'offset', items: true },
  { name: 'start', items: true },
  { name: 'paged' },
];

/**
 * The path segment before a page number, in the languages sites use it in.
 * `pages` is left out: `/pages/12` is as often the page with the id 12.
 */
export const PAGE_WORDS: ReadonlySet<string> = new Set([
  'page', 'sayfa', 'seite', 'pagina', 'página', 'pàgina', 'side', 'sida', 'sivu', 'strona', 'strana', 'stránka',
  'stranica', 'oldal', 'trang', 'halaman', 'страница', 'сторінка', 'σελίδα', 'ページ', '페이지',
]);

const REL_LABEL = 'rel="next"/"prev"';

/** How a page shows that it belongs to a paginated series */
export interface Pagination {
  /** The sign it shows, for a message: `?page=N`, `/page/N`, `/N` or `rel="next"/"prev"` */
  label: string;
  /** The query parameter that holds the number, or `path`; absent when only the rel links say so */
  method?: string;
  /** The number in the URL; absent when only the rel links say so */
  pageNumber?: number;
  /** The number stands alone at the end of the path (`/blog/3`): the page, not the URL, says that it counts pages */
  bare?: boolean;
}

function parsed(url: string, base?: string): URL | undefined {
  try {
    return new URL(url, base);
  } catch {
    return undefined;
  }
}

/** A path without its trailing slash, for comparing two of them */
function barePath(url: URL): string {
  return url.pathname.replace(/\/+$/, '').toLowerCase();
}

/** A path that ends in a number, cut before it: `/blog/3` is `/blog` and 3, and so is `/blog/3/index.html` */
function numberedPath(url: URL): { series: string; number: number } | undefined {
  const match = /^(.*)\/(\d+)(?:\/index\.(?:html?|php))?$/.exec(barePath(url));
  return match ? { series: match[1], number: parseInt(match[2], 10) } : undefined;
}

/** The number a URL ends in, page number or not */
export function trailingNumber(url: string): number | undefined {
  const at = parsed(url);
  return at && numberedPath(at)?.number;
}

/**
 * The page number a URL states outright: `?page=N` and its like, or `/page/N`.
 * A bare number at the end of the path is not one; see `readPagination`.
 */
export function pageNumberInUrl(url: string, params = PAGE_PARAMS): Required<Omit<Pagination, 'bare'>> | undefined {
  const at = parsed(url);
  if (!at) return undefined;
  const query = [...at.searchParams];
  for (const { name } of params) {
    const value = query.find(([key, text]) => key.toLowerCase() === name && /^\d/.test(text))?.[1];
    if (value !== undefined) return { label: `?${name}=N`, method: name, pageNumber: parseInt(value, 10) };
  }
  const path = numberedPath(at);
  if (!path) return undefined;
  let word = path.series.slice(path.series.lastIndexOf('/') + 1);
  try {
    word = decodeURIComponent(word).toLowerCase();
  } catch {
    // Not valid percent-encoding, so no page word either
  }
  return PAGE_WORDS.has(word) ? { label: `/${word}/N`, method: 'path', pageNumber: path.number } : undefined;
}

/** An address without the page number it states; `/blog/page/2` and `/blog?page=2` are `/blog` */
function withoutPageNumber(url: string): { list: string; numbered: boolean } {
  const at = new URL(url);
  // `?p=12` is a post in WordPress as often as a page number
  const page = pageNumberInUrl(url, PAGE_PARAMS.filter(({ name }) => name !== 'p'));
  let path = barePath(at);
  if (page?.method === 'path') path = numberedPath(at)!.series.replace(/\/[^/]*$/, '');
  else if (page) for (const name of [...at.searchParams.keys()]) if (name.toLowerCase() === page.method) at.searchParams.delete(name);
  at.searchParams.sort();
  return { list: `${at.host}${path}?${at.searchParams}`, numbered: page !== undefined };
}

/** Whether two addresses are pages of one list: the same apart from the page number at least one of them states */
export function pagesOfOneList(a: string, b: string): boolean {
  if (!parsed(a) || !parsed(b)) return false;
  const [one, other] = [withoutPageNumber(a), withoutPageNumber(b)];
  return (one.numbered || other.numbered) && one.list === other.list;
}

/**
 * Whether a page belongs to a paginated series, and which page of it the URL
 * says it is. The one definition of "paginated": every check that asks reads
 * it here.
 *
 * 1. The URL numbers the page outright: `?page=N` and its like, or `/page/N`.
 * 2. The URL ends in a bare number and the page confirms that it counts pages:
 *    its canonical is the same path without the number, or a rel=prev/next
 *    link names that path or the same path with another number. Alone, the
 *    number proves nothing: `/product/6` and `/blog/2024` end in one too. Nor
 *    does the canonical when the path before it ends in a number as well:
 *    `/t/topic/107/2` with the canonical `/t/topic/107` is reply 2 of topic 107,
 *    and only a rel=prev/next link says otherwise.
 * 3. The page declares rel=prev or rel=next.
 */
export function readPagination(page: IndexabilityInput): Pagination | undefined {
  const { $, url, finalUrl, baseUrl } = page;
  const stated = pageNumberInUrl(url);
  if (stated) return stated;

  const hrefs = ['prev', 'next'].map((rel) => $(`link[rel="${rel}"]`).attr('href')).filter((href) => !!href) as string[];
  // Read against the URL that served the page: `/blog/3` that redirects to `/blog` is `/blog`
  const served = parsed(finalUrl ?? url);
  const path = served && numberedPath(served);
  if (path && path.number > 1) {
    const { series, number } = path;
    const canonical = readCanonical(page);
    const first = canonical ? parsed(canonical) : undefined;
    const inSeries = (href: string) => {
      const to = parsed(href, baseUrl ?? served.href);
      if (!to) return false;
      const other = numberedPath(to);
      return barePath(to) === series || (other?.series === series && other.number !== number);
    };
    const seriesIsNumbered = /\/\d+$/.test(series);
    if ((first && !seriesIsNumbered && barePath(first) === series) || hrefs.some(inSeries)) {
      return { label: hrefs.length > 0 ? REL_LABEL : '/N', method: 'path', pageNumber: number, bare: true };
    }
  }
  return hrefs.length > 0 ? { label: REL_LABEL } : undefined;
}

/**
 * Whether the page is a later page of a series (page 2 and on), which repeats
 * the first one's title by design. `/tag/x/page/1` is the first page, so it is
 * compared; `?page=1` is not taken for one, because some systems (Drupal)
 * count from 0 there and mean the second page.
 *
 * `rel="prev"` marks it; `rel="next"` alone does not, because the first page
 * of a series links forward and is the page that should be compared. Nor does
 * a count of items (`?offset=N`, `?start=N`), which is 0 on the first page.
 */
export function isPaginatedPage(page: IndexabilityInput): boolean {
  if (page.$('link[rel="prev"]').length > 0) return true;
  const stated = pageNumberInUrl(page.url, PAGE_PARAMS.filter((param) => !param.items));
  if (stated) return stated.method !== 'path' || stated.pageNumber > 1;
  return readPagination(page)?.bare === true;
}
