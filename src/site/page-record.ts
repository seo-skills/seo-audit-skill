/**
 * What an audit keeps about each page beside its rule results: the facts a
 * page list filters on and a before/after comparison reads.
 *
 * Made from what the crawl already worked out (`SitePageInfo`, the response),
 * so it costs no request and no extra parse. Written once when the page is
 * scored; the fields only a finished crawl knows (links in, depth, whether a
 * canonical names another page) are filled in at the end.
 */
import type { AuditContext, SiteContext, SitePageInfo } from '../types.js';
import type { CrawledPage } from '../crawler/crawler.js';
import { redactUserinfo, stripUserinfo } from '../crawler/url-filter.js';
import { buildSitePageInfo } from '../crawler/crawler.js';

/** How the page's fetch ended */
export type PageState =
  /** A page, scored by every rule that applies to it (its status may be a 4xx or 5xx) */
  | 'audited'
  /** No page: the fetch failed */
  | 'error'
  /** Still rate-limited after its retries */
  | 'rate-limited'
  /** Redirects that never reach a page */
  | 'redirect-loop'
  /** Redirected to another site: recorded, not scored */
  | 'off-host';

/** Whether a search engine would index the page, and what stops it */
export type Indexability = 'indexable' | 'noindex' | 'blocked' | 'canonicalised' | 'error' | 'not-a-page';

export interface PageRecord {
  /** Place in the crawl, from 0: the order every report lists pages in */
  position: number;
  /** As requested */
  url: string;
  /** Where its redirects ended: the URL itself without any; null when there was no answer */
  finalUrl: string | null;
  state: PageState;
  /** Status of the last response; 0 when there was none */
  statusCode: number;
  /** Status of the first response: a 301 where `statusCode` is the 200 it led to */
  firstStatus: number;
  /** Redirects followed */
  redirects: number;
  /** Where the first redirect pointed; null when there was none */
  redirectTarget: string | null;
  error: string | null;
  contentType: string | null;
  /** Clicks from the start page */
  depth: number | null;
  indexability: Indexability;
  /** Why it is not indexable, in words; null when it is */
  indexabilityReason: string | null;
  nofollow: boolean;
  title: string | null;
  description: string | null;
  h1: string | null;
  canonical: string | null;
  lang: string | null;
  pageKind: string | null;
  /** Words of main content */
  wordCount: number | null;
  /** Time to the response, in ms */
  responseMs: number | null;
  /** Size of the HTML, uncompressed */
  sizeBytes: number | null;
  images: number;
  /** Pages of the site that link here */
  inlinks: number | null;
  /** Pages of the site this one links to */
  outlinks: number | null;
  /** Links to other sites */
  externalLinks: number;
  /** Listed in a sitemap the run read; null when it has read none yet, or never does */
  inSitemap: boolean | null;
  /** Hash of the visible text of the whole body */
  contentHash: string | null;
  /**
   * Hash of the main content with what changes on every load removed (see
   * `stableText` in `site/stable-text.ts`): the same between two audits unless the content was
   * edited, where a new build id or a "3 minutes ago" changes the HTML
   */
  mainHash: string | null;
}

function stateOf(page: CrawledPage): PageState {
  if (page.offHost) return 'off-host';
  if (page.redirectLoop) return 'redirect-loop';
  if (page.rateLimited) return 'rate-limited';
  return page.error ? 'error' : 'audited';
}

function indexabilityOf(
  state: PageState,
  info: SitePageInfo,
  servedUrl: string,
  same: (a: string, b: string) => boolean
): Pick<PageRecord, 'indexability' | 'indexabilityReason'> {
  const no = (indexability: Indexability, indexabilityReason: string) => ({ indexability, indexabilityReason });
  if (state === 'off-host') return no('not-a-page', 'redirects to another site');
  if (state === 'redirect-loop') return no('not-a-page', 'redirects in a loop');
  if (state === 'rate-limited') return no('error', 'the site rate-limited the request');
  if (state === 'error') return no('error', 'the page could not be fetched');
  if (info.statusCode < 200 || info.statusCode >= 300) return no('error', `returned HTTP ${info.statusCode}`);
  if (info.disallowed) return no('blocked', 'blocked by robots.txt');
  if (info.noindex) return no('noindex', 'noindex in a robots meta tag or X-Robots-Tag');
  if (info.canonical && !same(info.canonical, servedUrl)) {
    return no('canonicalised', `canonical names ${stripUserinfo(info.canonical)}`);
  }
  return { indexability: 'indexable', indexabilityReason: null };
}

/** A page's own text, with any URL credentials in it taken out */
function text(value: string | null | undefined): string | null {
  return value ? redactUserinfo(value) : (value ?? null);
}

/** What is known of a page; `site` adds what the finished crawl knows */
export function pageRecord(
  page: CrawledPage,
  position: number,
  options: { info?: SitePageInfo; depth?: number; site?: SiteContext; inSitemap?: boolean } = {}
): PageRecord {
  const { site } = options;
  const context: AuditContext | undefined = page.context ?? undefined;
  const info: SitePageInfo =
    options.info ??
    (context ? buildSitePageInfo(page, false) : { statusCode: 0, noindex: false, nofollow: false, disallowed: false, hreflangOut: {} });
  const state = stateOf(page);
  const chain = context?.redirectChain ?? [];
  const served = context?.finalUrl ?? page.url;
  const key = site?.normalize(page.url);
  const same = (a: string, b: string) => (site ? site.normalize(a) === site.normalize(b) : a === b);
  const read = state === 'audited';
  return {
    position,
    url: stripUserinfo(page.url),
    finalUrl: context?.finalUrl !== undefined ? stripUserinfo(context.finalUrl) : null,
    state,
    statusCode: context?.statusCode ?? 0,
    firstStatus: chain[0]?.statusCode ?? context?.statusCode ?? 0,
    redirects: Math.max(0, chain.length - 1),
    redirectTarget: chain[1] ? stripUserinfo(chain[1].url) : null,
    error: text(page.error),
    contentType: context?.headers?.['content-type'] ?? null,
    depth: (key !== undefined ? site?.depthByUrl.get(key) : undefined) ?? options.depth ?? null,
    ...indexabilityOf(state, info, served, same),
    nofollow: info.nofollow,
    title: text(info.title),
    description: text(info.description),
    h1: text(info.h1),
    canonical: info.canonical ? stripUserinfo(info.canonical) : null,
    lang: info.lang ?? null,
    pageKind: info.pageKind ?? null,
    wordCount: info.wordCount ?? null,
    responseMs: read ? Math.round(context!.responseTime) : null,
    sizeBytes: info.sizeBytes ?? null,
    images: context?.images?.length ?? 0,
    inlinks: key !== undefined ? (site!.inboundLinksByUrl.get(key)?.size ?? 0) : null,
    outlinks: key !== undefined ? (site!.outboundLinksByUrl?.get(key)?.size ?? 0) : null,
    externalLinks: context?.links?.filter((link) => !link.isInternal).length ?? 0,
    inSitemap: options.inSitemap ?? null,
    contentHash: info.contentHash ?? null,
    mainHash: info.mainHash ?? null,
  };
}

/** Pages that count in an audit: all but those that led to another site */
export function countsAsPage(record: Pick<PageRecord, 'state'>): boolean {
  return record.state !== 'off-host';
}
