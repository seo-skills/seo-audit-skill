/**
 * What an audit keeps about each page beside its rule results: the facts a
 * page list filters on and a before/after comparison reads.
 *
 * Made from what the crawl already worked out (`SitePageInfo`, the response),
 * so it costs no request and no extra parse. Written once when the page is
 * scored; the fields only a finished crawl knows (links in, depth, whether a
 * canonical names another page) are filled in at the end.
 */
import type { AuditContext, PageMetricValues, SiteContext, SitePageInfo } from '../types.js';
import type { CrawledPage } from '../crawler/crawler.js';
import { redactUserinfo, stripUserinfo } from '../crawler/url-filter.js';
import { buildSitePageInfo } from '../crawler/crawler.js';
import { linkingPageCount } from './redirect-aliases.js';
import { onlyRedirects } from '../pages/redirect-pages.js';
import { compressionOf, type HtmlCompression } from '../pages/page-says.js';

/** How the page's fetch ended */
export type PageState =
  /** A page, scored by every rule that applies to it (its status may be a 4xx or 5xx) */
  | 'audited'
  /** No page: the fetch failed */
  | 'error'
  /** Still rate-limited after its retries */
  | 'rate-limited'
  /** Redirects to a page the crawl has under another address, which carries its findings: only the redirect was judged */
  | 'redirect'
  /** Redirects that never reach a page */
  | 'redirect-loop'
  /** Redirected to another site: recorded, not scored */
  | 'off-host'
  /** Answered with a file, not an HTML page: recorded, not scored */
  | 'not-html';

/** Whether a search engine would index the page, and what stops it */
export type Indexability = 'indexable' | 'noindex' | 'blocked' | 'canonicalised' | 'redirect' | 'error' | 'not-a-page';

/**
 * What became of the page's browser render, so that a missing vital can be
 * told apart: `off` was never asked for, `done` is a page measured in the
 * browser (a vital it lacks was not reported by it), `time-limit`,
 * `load-timeout` and `failed` ended without a reading, `skipped` is an address
 * with nothing of its own to measure (no answer, a redirect, another site).
 */
export type RenderState = 'off' | 'done' | 'time-limit' | 'load-timeout' | 'failed' | 'skipped';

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
  /** Its own robots directives say noindex, whatever else keeps it out of the index; null when there was no page to read */
  noindex?: boolean | null;
  title: string | null;
  description: string | null;
  h1: string | null;
  canonical: string | null;
  lang: string | null;
  pageKind: string | null;
  /** Types of its structured data (`Product, Offer`); empty when it has none, null when that is not known */
  schemaTypes?: string | null;
  /** The hreflang codes it names (`de, en-gb`); empty when it names none, null when that is not known */
  hreflangCodes?: string | null;
  /** The day it says it was last changed; empty when it says none, null when that is not known */
  modifiedOn?: string | null;
  /** How its HTML came compressed; null without a page, or without the headers of its response */
  compression?: HtmlCompression | null;
  /** Words of main content */
  wordCount: number | null;
  /** Time to the response, in ms */
  responseMs: number | null;
  /** Size of the HTML, uncompressed */
  sizeBytes: number | null;
  /** null for a URL that only redirects, like every number of the page's own */
  images: number | null;
  /** Pages of the site that link here */
  inlinks: number | null;
  /** Pages of the site this one links to */
  outlinks: number | null;
  /** Links to other sites */
  externalLinks: number | null;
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
  /** null only when the record was not made by a run */
  render: RenderState | null;
  /** Core Web Vitals as measured in the browser; null where it gave no reading, never 0 for that */
  lcpMs: number | null;
  cls: number | null;
  /** From a simulated interaction, the only kind a crawl can make */
  inpMs: number | null;
  fcpMs: number | null;
  ttfbMs: number | null;
  tbtMs: number | null;
  domNodes: number | null;
  /** The other numbers its rules read, by name (see `page-metrics.ts`) */
  metrics: PageMetricValues;
}

function stateOf(page: CrawledPage, redirect: boolean): PageState {
  if (page.offHost) return 'off-host';
  if (page.notHtml) return 'not-html';
  if (page.redirectLoop) return 'redirect-loop';
  if (page.rateLimited) return 'rate-limited';
  if (page.error) return 'error';
  return redirect ? 'redirect' : 'audited';
}

function indexabilityOf(
  state: PageState,
  info: SitePageInfo,
  servedUrl: string,
  same: (a: string, b: string) => boolean
): Pick<PageRecord, 'indexability' | 'indexabilityReason'> {
  const no = (indexability: Indexability, indexabilityReason: string) => ({ indexability, indexabilityReason });
  if (state === 'off-host') return no('not-a-page', 'redirects to another site');
  if (state === 'not-html') return no('not-a-page', 'a file, not an HTML page');
  if (state === 'redirect-loop') return no('not-a-page', 'redirects in a loop');
  if (state === 'redirect') {
    const to = `redirects to ${stripUserinfo(servedUrl)}`;
    return no('redirect', info.statusCode >= 400 ? `${to}, which returned HTTP ${info.statusCode}` : to);
  }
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

function renderOf(context: AuditContext | undefined, state: PageState, asked: boolean): RenderState {
  if (state === 'redirect') return asked ? 'skipped' : 'off';
  if (context?.renderProblem) return context.renderProblem.kind;
  // `in`, not a read: a parked page would unpack its document
  const visited = context && ('renderedHtml' in context || context.renderDiagnostics || Object.keys(context.cwv ?? {}).length > 0);
  if (visited) return 'done';
  if (!asked) return 'off';
  return state === 'audited' ? 'failed' : 'skipped';
}

const NOTHING_READ: SitePageInfo = { statusCode: 0, noindex: false, nofollow: false, disallowed: false, hreflangOut: {} };

/**
 * What is known of a page; `site` adds what the finished crawl knows.
 * `redirect`: the URL only redirects, so nothing of the page it leads to is
 * its own. A finished crawl tells; while it runs, its caller has to.
 */
export function pageRecord(
  page: CrawledPage,
  position: number,
  options: { info?: SitePageInfo; depth?: number; site?: SiteContext; inSitemap?: boolean; render?: boolean; redirect?: boolean } = {}
): PageRecord {
  const { site } = options;
  const context: AuditContext | undefined = page.context ?? undefined;
  const state = stateOf(page, options.redirect ?? onlyRedirects({ url: page.url, site }));
  const redirect = state === 'redirect';
  const info: SitePageInfo = redirect ? { ...NOTHING_READ, statusCode: page.context.statusCode } : (options.info ?? (context ? buildSitePageInfo(page, false) : NOTHING_READ));
  const chain = context?.redirectChain ?? [];
  const headers = context?.headers ?? {};
  const served = context?.finalUrl ?? page.url;
  const key = site?.normalize(page.url);
  const same = (a: string, b: string) => (site ? site.normalize(a) === site.normalize(b) : a === b);
  const read = state === 'audited';
  const vitals = (!redirect && context?.cwv) || {};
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
    contentType: redirect ? null : (context?.headers?.['content-type'] ?? null),
    depth: (key !== undefined ? site?.depthByUrl.get(key) : undefined) ?? options.depth ?? null,
    ...indexabilityOf(state, info, served, same),
    nofollow: info.nofollow,
    noindex: read ? info.noindex : null,
    title: text(info.title),
    description: text(info.description),
    h1: text(info.h1),
    canonical: info.canonical ? stripUserinfo(info.canonical) : null,
    lang: info.lang ?? null,
    pageKind: info.pageKind ?? null,
    schemaTypes: info.schemaTypes ?? null,
    hreflangCodes: info.hreflangCodes ?? null,
    modifiedOn: info.modifiedOn ?? null,
    compression: read && Object.keys(headers).length > 0 ? compressionOf(headers) : null,
    wordCount: info.wordCount ?? null,
    responseMs: read || state === 'not-html' ? Math.round(context!.responseTime) : null,
    sizeBytes: info.sizeBytes ?? null,
    images: redirect ? null : (context?.images?.length ?? 0),
    inlinks: key !== undefined ? linkingPageCount(site!, key) : null,
    outlinks: key !== undefined && !redirect ? (site!.outboundLinksByUrl?.get(key)?.size ?? 0) : null,
    externalLinks: redirect ? null : (context?.links?.filter((link) => !link.isInternal).length ?? 0),
    inSitemap: options.inSitemap ?? null,
    contentHash: info.contentHash ?? null,
    mainHash: info.mainHash ?? null,
    render: renderOf(context, state, options.render === true),
    lcpMs: vitals.lcp ?? null,
    cls: vitals.cls ?? null,
    inpMs: vitals.inp ?? null,
    fcpMs: vitals.fcp ?? null,
    ttfbMs: vitals.ttfb ?? null,
    tbtMs: vitals.tbt ?? null,
    domNodes: null,
    metrics: {},
  };
}

/** Pages that count in an audit: all but those that led to another site, and files */
export function countsAsPage(record: Pick<PageRecord, 'state'>): boolean {
  return record.state !== 'off-host' && record.state !== 'not-html';
}
