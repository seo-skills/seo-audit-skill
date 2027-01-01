import * as cheerio from 'cheerio';
import { ACCEPT_LANGUAGE, getUserAgent } from './user-agent.js';
import { AuditError, rethrowIfAborted, throwIfAborted } from '../shared/errors.js';
import { parseSetCookieHeaders } from './cookies.js';
import type { Cheerio, CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import type {
  AuditContext,
  LinkInfo,
  ImageInfo,
  CoreWebVitals,
  InvalidLinkInfo,
  SpecialLinkInfo,
  FigureInfo,
  InlineSvgInfo,
  PictureElementInfo,
  CookieInfo,
  RedirectChainEntry,
} from '../types.js';
import { netFetch, readBodyCapped, MAX_PAGE_BYTES } from '../net/fetch.js';
import type { AnswerWatch } from '../net/hop-watcher.js';
import { isInSiteFrame, pageAnchors } from './page-anchors.js';
import { linkedFiles } from '../site/page-files.js';
import { namedImages } from '../site/named-images.js';
import { imageAttribute, imageSource, inTemplate, pageImgs, srcsetUrls, waitsForScript } from './image-source.js';
import { loadedFiles } from './image-candidates.js';
import { stripUserinfo } from './url-filter.js';
import { mistypedHttpScheme } from './mistyped-scheme.js';
import { decodeHtml, type PageEncoding } from '../net/decode.js';
import { replayedResponseTime, replayScope } from '../net/replay.js';
import { requestSignal } from '../net/request-signal.js';
import { parseHtml } from '../pages/parse-html.js';
import { writtenText } from '../pages/written-text.js';

/**
 * Result of fetching a page
 */
export interface FetchResult {
  /** Raw HTML content */
  html: string;
  /** Cheerio instance for DOM querying */
  $: CheerioAPI;
  /** The encoding the body was read in */
  encoding?: PageEncoding;
  /** Bytes of the body as they arrived, compressed when the server compressed it; absent when no request was made for it */
  receivedBytes?: number;
  /** HTTP response headers */
  headers: Record<string, string>;
  /** HTTP status code */
  statusCode: number;
  /** Response time in milliseconds */
  responseTime: number;
  /**
   * Cookies set by the server on this response.
   *
   * Optional because not every FetchResult comes from a live fetch: pages
   * replayed from a stored crawl have no recoverable Set-Cookie headers, and
   * an empty array there would read as "this page sets no cookies" rather
   * than "we do not know".
   */
  cookies?: CookieInfo[];
  /**
   * Every hop taken to reach this page, in order, when the caller asked for
   * redirect tracking.
   *
   * Optional because tracking costs an extra manual follow loop and only the
   * page-audit path needs it: the rules that fetch robots.txt and sitemaps
   * through this function do not. Absent means "not recorded", which is what
   * `redirect-loop` and `redirect-broken` report as unmeasured — distinct from
   * an empty chain, which would claim the page was reached directly.
   */
  redirectChain?: RedirectChainEntry[];
  /**
   * The URL that answered, after redirects: the last hop of a tracked chain,
   * or the response's own URL when redirects were followed silently.
   */
  finalUrl?: string;
  /**
   * The redirects never reached a page: they loop back to a URL already
   * visited, or run past {@link MAX_TRACKED_REDIRECTS} hops. `html` is empty
   * and `redirectChain` ends with the repeated URL, so `redirect-loop` can
   * read the loop. Set only when redirects are tracked.
   */
  redirectFailure?: RedirectFailure;
}

/** Why tracked redirects ended without a page */
export interface RedirectFailure {
  kind: 'loop' | 'too-many';
  /**
   * The URLs visited, in order, ending with the repeat for a loop. At most 21
   * (20 hops), with any `user:password@` removed: it is printed.
   */
  cycle: string[];
}

/**
 * Fetch a page with HTTP GET and parse with Cheerio
 * @param url - URL to fetch
 * @param timeout - Request timeout in milliseconds (default: 30000)
 * @returns FetchResult with html, $, headers, statusCode, responseTime
 */
/** Content types that can meaningfully be audited as a web page. */
const AUDITABLE_CONTENT_TYPES = ['text/html', 'application/xhtml+xml'];

/**
 * Reject responses that are not an auditable HTML page.
 *
 * Nothing used to check this, so a zero-byte body or a JSON response was parsed
 * as HTML and scored like any other page — an empty response scored 84/100,
 * because most rules pass when the thing they check is simply absent. A score
 * is worse than an error there: it is confidently wrong.
 *
 * Callers that audit a page apply this; fetchPage itself does not, because it
 * is also how rules retrieve robots.txt and other non-HTML resources.
 *
 * @param url - The URL that was fetched, for the message
 * @param contentType - Raw Content-Type header, if the server sent one
 * @param html - The response body
 * @returns Why the response cannot be audited, or null when it can
 */
export function unauditableReason(
  url: string,
  contentType: string | null,
  html: string
): string | null {
  if (html.trim().length === 0) {
    return `${url} returned an empty response body, so there is nothing to audit`;
  }

  const type = (contentType ?? '').split(';')[0]!.trim().toLowerCase();

  if (type && !AUDITABLE_CONTENT_TYPES.includes(type)) {
    return `${url} returned ${type}, which is not an HTML page`;
  }

  // Some servers omit Content-Type entirely; fall back to looking for markup
  // rather than rejecting a page that is genuinely HTML.
  if (!type && !/<\s*(!doctype|html|head|body)\b/i.test(html)) {
    return `${url} returned no Content-Type and no HTML markup`;
  }

  return null;
}

/**
 * Why a run cannot start from this answer, or null when it can.
 *
 * Most rules pass when the thing they check is absent, so an error page or an
 * empty body scored as a page reads healthy: a site answering 500 to every
 * request came out at 89/100 and passed `--fail-under`. The status is named
 * first, whatever the error's body holds, with where the start URL was
 * redirected: after a 301 to a 404 the address that failed is not the one the
 * user typed.
 */
export function startPageProblem(
  url: string,
  answer: Pick<FetchResult, 'statusCode' | 'headers' | 'html' | 'redirectChain' | 'finalUrl'>
): AuditError | null {
  if (answer.statusCode >= 400) {
    const finalUrl = answer.finalUrl ?? answer.redirectChain?.at(-1)?.url ?? url;
    const via = finalUrl !== url ? ` (redirected to ${finalUrl})` : '';
    return new AuditError('http-error', `The page returned HTTP ${answer.statusCode}${via}.`);
  }
  const unauditable = unauditableReason(url, answer.headers['content-type'] ?? null, answer.html);
  return unauditable ? new AuditError('non-html', unauditable) : null;
}

/** Hop limit when following redirects by hand, matching browser behaviour. */
export const MAX_TRACKED_REDIRECTS = 20;

/** Request headers shared by both fetch paths. */
function pageRequestHeaders(): Record<string, string> {
  return {
    'User-Agent': getUserAgent(),
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': ACCEPT_LANGUAGE,
  };
}

/**
 * Options for {@link fetchPage}
 */
export interface FetchPageOptions {
  /**
   * Record every hop taken to reach the page.
   *
   * Off by default: it costs a manual follow loop, and only the page-audit
   * path needs the chain. `redirect: 'follow'` discards it, which is why
   * `redirect-loop` and `redirect-broken` had nothing to read.
   */
  trackRedirects?: boolean;
  /**
   * Hand back redirects that loop or run past the hop limit as a result
   * (`redirectFailure`) instead of throwing. A crawl sets it: a loop deep in
   * a site is a finding about that URL, not the end of the run.
   */
  keepRedirectFailure?: boolean;
  /** Cancels the request; the run's signal, combined with the timeout */
  signal?: AbortSignal;
}

/** The hop a page fetch failed at, by the error it threw */
const failedUrls = new WeakMap<Error, string>();

/** The URL whose request threw `error`: a redirect's target, when the page had one */
export function failedUrlOf(error: unknown): string | undefined {
  return error instanceof Error ? failedUrls.get(error) : undefined;
}

/** The size of a body as it arrives */
interface ReceivedBody {
  bytes: number;
}

/** Counts the last answer's body alone: a redirect on the way, or a request sent again, starts it over */
const countInto = (received: ReceivedBody): AnswerWatch => ({
  onAnswer: () => (received.bytes = 0),
  onBody: (bytes) => (received.bytes += bytes),
});

/**
 * Walk a redirect chain by hand, returning the first non-redirect response.
 *
 * Stops early on a URL already seen so the chain still carries the repeat for
 * `redirect-loop` to find, rather than spending the full hop budget on it. A
 * loop, or a chain longer than the hop limit, comes back as a result with no
 * page: inside a crawl it is a finding about that URL, and only the caller
 * knows whether it is also the end of the run.
 */
async function fetchFollowingRedirects(
  url: string,
  signal: AbortSignal
): Promise<{ response: Response; received: ReceivedBody; chain: RedirectChainEntry[]; failure?: RedirectFailure }> {
  const chain: RedirectChainEntry[] = [];
  const seen = new Map<string, number>();
  let currentUrl = url;

  for (let hop = 0; ; hop++) {
    const received: ReceivedBody = { bytes: 0 };
    const response = await netFetch(currentUrl, {
      method: 'GET',
      signal,
      headers: pageRequestHeaders(),
      redirect: 'manual',
    }, countInto(received)).catch((error: unknown) => {
      if (error instanceof Error) failedUrls.set(error, currentUrl);
      throw error;
    });

    chain.push({ url: currentUrl, statusCode: response.status });

    const location =
      response.status >= 300 && response.status < 400
        ? response.headers.get('location')
        : null;
    if (!location) return { response, received, chain };

    const nextUrl = new URL(location, currentUrl).href;
    seen.set(currentUrl, response.status);
    const repeated = seen.get(nextUrl);
    if (repeated !== undefined || hop >= MAX_TRACKED_REDIRECTS) {
      // A looping URL has no page to audit, and the 3xx body it would hand
      // back reads as "empty response", which hides the actual cause
      await response.body?.cancel().catch(() => {});
      const kind = repeated !== undefined ? 'loop' : 'too-many';
      if (kind === 'loop') chain.push({ url: nextUrl, statusCode: repeated! });
      const cycle = [...chain.map((entry) => entry.url), ...(kind === 'loop' ? [] : [nextUrl])]
        .slice(0, MAX_TRACKED_REDIRECTS + 1)
        .map(stripUserinfo);
      return { response, received, chain, failure: { kind, cycle } };
    }
    await response.body?.cancel().catch(() => {});
    currentUrl = nextUrl;
  }
}

/**
 * The error that ends a run whose start URL never reached a page. A loop or
 * an overflow further into a crawl is a finding instead (see the crawler).
 */
export function redirectFailureError(url: string, failure: RedirectFailure): AuditError {
  return failure.kind === 'loop'
    ? new AuditError('redirect-loop', `${url} redirects in a loop: ${failure.cycle.join(' -> ')}`)
    : new AuditError('too-many-redirects', `${url} exceeded ${MAX_TRACKED_REDIRECTS} redirects: ${failure.cycle.join(' -> ')}`);
}

export async function fetchPage(
  url: string,
  timeout = 30000,
  options: FetchPageOptions = {}
): Promise<FetchResult> {
  // Under replay, a request this fetch had no recording for is the page's
  const scope = replayScope('page');
  return scope ? scope.run(() => fetchPageOnce(url, timeout, options)) : fetchPageOnce(url, timeout, options);
}

async function fetchPageOnce(url: string, timeout: number, options: FetchPageOptions): Promise<FetchResult> {
  throwIfAborted(options.signal);
  const request = requestSignal(timeout, options.signal);

  const startTime = performance.now();

  try {
    let response: Response;
    let received: ReceivedBody = { bytes: 0 };
    let redirectChain: RedirectChainEntry[] | undefined;

    if (options.trackRedirects) {
      const tracked = await fetchFollowingRedirects(url, request.signal);
      response = tracked.response;
      received = tracked.received;
      redirectChain = tracked.chain;
      if (tracked.failure) {
        if (!options.keepRedirectFailure) throw redirectFailureError(url, tracked.failure);
        return {
          html: '',
          $: cheerio.load(''),
          headers: {},
          statusCode: response.status,
          responseTime: Math.round(performance.now() - startTime),
          redirectChain,
          redirectFailure: tracked.failure,
        };
      }
    } else {
      response = await netFetch(url, {
        method: 'GET',
        signal: request.signal,
        headers: pageRequestHeaders(),
        redirect: 'follow',
      }, countInto(received));
    }

    const responseTime = performance.now() - startTime;
    const { text: html, encoding } = decodeHtml(await readBodyCapped(response, MAX_PAGE_BYTES), response.headers.get('content-type'));

    const $ = parseHtml(html);

    // Convert headers to plain object
    const headers: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });

    return {
      html,
      $,
      encoding,
      ...(received.bytes > 0 && { receivedBytes: received.bytes }),
      headers,
      statusCode: response.status,
      responseTime: replayedResponseTime(url, Math.round(responseTime)),
      cookies: parseSetCookieHeaders(response.headers),
      ...(redirectChain && { redirectChain }),
      finalUrl: redirectChain ? redirectChain[redirectChain.length - 1]!.url : response.url || url,
    };
  } catch (error) {
    // A cancelled run and a slow server both surface as AbortError; tell them
    // apart here so callers never mistake a cancellation for a timeout.
    rethrowIfAborted(error, options.signal);
    if (request.timedOut()) {
      throw new AuditError('timeout', `${url} did not respond within ${timeout} ms`, { cause: error });
    }
    throw error;
  } finally {
    request.dispose();
  }
}

/**
 * Fetch a URL's status for link checking: HEAD first, confirmed with GET when
 * HEAD fails.
 *
 * Some servers answer HEAD with an error that GET does not get (bsky.app
 * returns 404, others 405 or 501) or drop it, and a single check that times
 * out is often transient. Callers report this status as the one a visitor
 * would get, so a failure is only returned once GET agrees.
 *
 * @param url - URL to check
 * @param timeout - Request timeout in milliseconds per attempt (default: 10000)
 * @param signal - The run's cancellation signal; a cancelled check throws
 * @returns HTTP status code, or 0 for a timeout or network error
 */
export async function fetchUrl(url: string, timeout = 10000, signal?: AbortSignal): Promise<number> {
  const headStatus = await requestStatus(url, 'HEAD', timeout, signal);
  if (headStatus !== 0 && headStatus < 400) return headStatus;

  const getStatus = await requestStatus(url, 'GET', timeout, signal);
  return getStatus === 0 ? headStatus : getStatus;
}

/** One status request; GET bodies are discarded unread. */
async function requestStatus(
  url: string,
  method: 'HEAD' | 'GET',
  timeout: number,
  signal?: AbortSignal
): Promise<number> {
  throwIfAborted(signal);
  const request = requestSignal(timeout, signal);

  try {
    const response = await netFetch(url, {
      method,
      signal: request.signal,
      headers: {
        'User-Agent': getUserAgent(),
      },
      redirect: 'follow',
    });
    await response.body?.cancel().catch(() => {});

    return response.status;
  } catch (error) {
    rethrowIfAborted(error, signal);
    return 0; // Timeout or network error
  } finally {
    request.dispose();
  }
}

/**
 * Result of link extraction including invalid links
 */
interface LinkExtractionResult {
  links: LinkInfo[];
  invalidLinks: InvalidLinkInfo[];
}

/**
 * An element's text as a visitor with scripts on reads it. `.text()` also
 * returns what a <noscript> holds: a lazy image inside a link was read as the
 * link's text, tag and all. Words in blocks of their own stay apart.
 */
export function shownText($el: Cheerio<Element>): string {
  if ($el.find('noscript, script, style, template').length === 0) return writtenText($el).trim();
  const copy = $el.clone();
  copy.find('noscript, script, style, template').remove();
  return writtenText(copy).trim();
}

/** What the images in a link say, for a link with no text of its own */
export function imageAltOf($: CheerioAPI, $el: Cheerio<Element>): string {
  return $el
    .find('img[alt]')
    .toArray()
    .map((img) => $(img).attr('alt')!.trim())
    .filter(Boolean)
    .join(' ')
    .slice(0, 200);
}

/** "Back to top", as the last line of a table of contents */
const TO_THE_TOP = /(?<!\p{L})(?:top|başa|yukarı|anfang|oben|haut|arriba|inicio|inizio|topo)(?!\p{L})/iu;

/**
 * Whether a `#` link is a line of a table of contents ("Overview"): the first of its list, or one
 * that says it leads to the top, and the only one that does, among links to sections of the page.
 * One further down stands for a heading that got no id.
 */
function opensContents($: CheerioAPI, element: Element): boolean {
  // An item with a list of its own opens a menu
  if ($(element).closest('li').find('ul, ol').length > 0) return false;
  const list = $(element).closest('ul, ol, nav');
  const hrefs = list.find('a[href]').toArray().map((el) => $(el).attr('href')!.trim());
  return hrefs.length > 2 && hrefs.every((href) => href.startsWith('#')) && hrefs.filter((href) => href === '#').length === 1 && (hrefs[0] === '#' || TO_THE_TOP.test($(element).text()));
}

/**
 * Extract links from parsed HTML
 * @param $ - Cheerio instance
 * @param baseUrl - What relative links resolve against: the final URL with `<base href>` applied
 * @param internalHosts - The hosts a link must have to count as internal (see `createAuditContext`)
 * @returns Object with valid links and invalid links
 */
function extractLinks($: CheerioAPI, baseUrl: string, internalHosts: { has(host: string): boolean }): LinkExtractionResult {
  const links: LinkInfo[] = [];
  const invalidLinks: InvalidLinkInfo[] = [];

  const siteFrames = new Map<Element, boolean>();

  for (const element of pageAnchors($)) {
    const $el = $(element);
    const href = $el.attr('href');
    const ownText = shownText($el);
    const text = (ownText || $el.attr('title') || '').slice(0, 200);
    const imageAlt = ownText ? '' : imageAltOf($, $el);

    const isButton = $el.attr('role')?.trim().toLowerCase() === 'button' && { isButton: true as const };

    // Check for empty or hash-only href
    if (!href || href === '' || href === '#') {
      invalidLinks.push({
        href: href || '',
        reason: 'empty',
        text,
        ...isButton,
        ...(href === '#' && opensContents($, element) && { opensContents: true as const }),
      });
      continue;
    }

    // Check for javascript: URLs
    if (/^javascript:/i.test(href)) {
      invalidLinks.push({
        href,
        reason: 'javascript',
        text,
        ...isButton,
      });
      continue;
    }

    // Skip mailto:, tel:, and data: URLs (handled separately)
    if (/^\s*(?:mailto:|tel:|data:)/i.test(href)) {
      continue;
    }

    // A quote was never closed, and the address runs on into the tags after it
    if (/<\/?[a-z][^>]*>/i.test(href)) {
      invalidLinks.push({ href: href.replace(/\s+/g, ' ').slice(0, 200), reason: 'malformed', text });
      continue;
    }

    try {
      // Resolve relative URLs
      const resolvedUrl = new URL(href, baseUrl);
      const normalizedHref = resolvedUrl.href;

      // A browser cannot open it either, whatever host it names
      if (mistypedHttpScheme(normalizedHref) !== null) {
        invalidLinks.push({ href, reason: 'malformed', text });
        continue;
      }

      // Determine if internal: against the site, not wherever <base> points.
      // `podcast://example.com/feed` opens an app and is no page of the site
      const isInternal = /^https?:$/.test(resolvedUrl.protocol) && internalHosts.has(resolvedUrl.host);

      // Check for nofollow
      const rel = ($el.attr('rel') || '').toLowerCase();
      const isNoFollow = rel.includes('nofollow');
      const isImage = !ownText && $el.find('img, svg').length > 0;

      links.push({
        href: normalizedHref,
        text,
        ...(imageAlt && { imageAlt }),
        isInternal,
        isNoFollow,
        ...(/\bsponsored\b/.test(rel) && { isSponsored: true as const }),
        ...(/\bugc\b/.test(rel) && { isUgc: true as const }),
        ...(isImage && { isImage: true as const }),
        inChrome: isInSiteFrame($, element, siteFrames),
      });
    } catch {
      // Malformed URL
      invalidLinks.push({
        href,
        reason: 'malformed',
        text,
      });
    }
  }

  return { links, invalidLinks };
}

/** A `tel:` or `mailto:` value with its `%20` and `%40` read as what they stand for */
function readEscapes(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * Validate email format (basic validation)
 */
function isValidEmail(email: string): { isValid: boolean; issue?: string } {
  if (!email) {
    return { isValid: false, issue: 'Empty email address' };
  }
  if (email.startsWith('//')) {
    return { isValid: false, issue: 'Written as mailto://, which opens no address; write mailto: without slashes' };
  }
  // Basic email regex - checks for format: something@something.something
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(email)) {
    return { isValid: false, issue: 'Invalid email format' };
  }
  return { isValid: true };
}

/**
 * Validate phone number format (E.164-ish: digits, spaces, dashes, parens, plus).
 * Three to six digits alone are a short number, such as a city's 153 or an emergency line.
 */
function isValidPhone(phone: string): { isValid: boolean; issue?: string } {
  if (!phone) {
    return { isValid: false, issue: 'Empty phone number' };
  }
  if (/^\d{3,6}$/.test(phone)) return { isValid: true };
  // Remove allowed characters and check if remaining are digits
  const cleaned = phone.replace(/[\s\-\(\)\+\.]/g, '');
  if (!/^\d{7,15}$/.test(cleaned)) {
    return { isValid: false, issue: 'Invalid phone format (should be 7-15 digits, or a short number of 3-6)' };
  }
  return { isValid: true };
}

/**
 * Extract special protocol links (tel:, mailto:) from parsed HTML
 * @param $ - Cheerio instance
 * @returns Array of SpecialLinkInfo objects
 */
function extractSpecialLinks($: CheerioAPI): SpecialLinkInfo[] {
  const specialLinks: SpecialLinkInfo[] = [];

  for (const element of pageAnchors($)) {
    const $el = $(element);
    // Whitespace around an address is dropped before it is read (URL Standard)
    const href = $el.attr('href')?.trim();
    if (!href) continue;

    const text = (shownText($el) || $el.attr('title') || '').slice(0, 200);

    // Check for tel: links
    if (/^tel:/i.test(href)) {
      const value = href.replace(/^tel:/i, '');
      const validation = isValidPhone(readEscapes(value));
      specialLinks.push({
        type: 'tel',
        href,
        value,
        text,
        isValid: validation.isValid,
        ...(validation.issue && { issue: validation.issue }),
      });
      continue;
    }

    // Check for mailto: links
    if (/^mailto:/i.test(href)) {
      // Extract email (before any ? for subject/body params)
      const [value, query = ''] = href.replace(/^mailto:/i, '').split('?');
      // A share link names a message and leaves the address to the visitor:
      // `to` is optional (RFC 6068, section 2)
      const composes = !value && /(?:^|&)(?:to|cc|bcc|subject|body)=[^&]/i.test(query);
      const validation = composes
        ? { isValid: true }
        : !value && query
          ? { isValid: false, issue: 'Names no address, subject or body, so it opens an empty message' }
          : isValidEmail(readEscapes(value));
      specialLinks.push({
        type: 'mailto',
        href,
        value,
        text,
        isValid: validation.isValid,
        ...(validation.issue && { issue: validation.issue }),
      });
    }
  }

  return specialLinks;
}

/**
 * Extract images from parsed HTML
 * @param $ - Cheerio instance
 * @param baseUrl - Base URL for resolving relative image sources
 * @returns Array of ImageInfo objects
 */
export function extractImages($: CheerioAPI, baseUrl: string): ImageInfo[] {
  const images: ImageInfo[] = [];

  for (const element of pageImgs($)) {
    const $el = $(element);
    // An image drawn inline (a `data:` URI and no other address) has no file to judge
    const source = imageSource($, element);
    if (!source) continue;

    let resolvedSrc = source.url;
    try {
      resolvedSrc = new URL(source.url, baseUrl).href;
    } catch {
      // Keep original if resolution fails
    }

    const alt = imageAttribute(element, source, 'alt');
    // The two sizes come from one tag: a placeholder's 1x1 beside the copy's width would describe neither
    const sized = 'width' in source.tag.attribs || 'height' in source.tag.attribs ? source.tag : element;
    const loaded = loadedFiles(source, baseUrl);
    const loading = $el.attr('loading')?.trim().toLowerCase();

    images.push({
      src: resolvedSrc,
      alt: alt ?? '',
      hasAlt: alt !== undefined,
      width: sized.attribs['width'],
      height: sized.attribs['height'],
      isLazyLoaded: loading === 'lazy' || source.lazy || waitsForScript(element),
      ...(loaded !== null && { loaded }),
    });
  }

  return images;
}

/**
 * Extract figure elements from parsed HTML
 * @param $ - Cheerio instance
 * @param baseUrl - Base URL the figures' images resolve against
 * @returns Array of FigureInfo objects
 */
function extractFigures($: CheerioAPI, baseUrl: string): FigureInfo[] {
  const figures: FigureInfo[] = [];

  $('figure').each((_, element) => {
    if (inTemplate(element)) return;
    const $el = $(element);
    const $figcaption = $el.find('figcaption');
    const $images = $el.find('img');
    const images = $images.toArray().flatMap((img) => {
      const url = imageSource($, img)?.url;
      try {
        return url ? [new URL(url, baseUrl).href] : [];
      } catch {
        return [url!];
      }
    });

    figures.push({
      hasFigcaption: $figcaption.length > 0,
      imageCount: $images.length,
      captionText: $figcaption.text().trim().slice(0, 200) || undefined,
      ...(images.length > 0 && { images }),
    });
  });

  return figures;
}

/**
 * Extract inline SVG elements from parsed HTML
 * @param $ - Cheerio instance
 * @returns Array of InlineSvgInfo objects
 */
function extractInlineSvgs($: CheerioAPI): InlineSvgInfo[] {
  const svgs: InlineSvgInfo[] = [];

  $('svg').each((_, element) => {
    const $el = $(element);
    const html = $.html($el);

    svgs.push({
      sizeBytes: Buffer.byteLength(html, 'utf8'),
      hasViewBox: $el.attr('viewBox') !== undefined,
      hasTitle: $el.find('title').length > 0,
      snippet: html.slice(0, 100),
    });
  });

  return svgs;
}

/**
 * Extract picture elements from parsed HTML
 * @param $ - Cheerio instance
 * @returns Array of PictureElementInfo objects
 */
function extractPictureElements($: CheerioAPI): PictureElementInfo[] {
  const pictures: PictureElementInfo[] = [];

  $('picture').each((_, element) => {
    if (inTemplate(element)) return;
    const $el = $(element);
    const $img = $el.find('img');
    const $sources = $el.find('source');

    const sourceTypes: string[] = [];
    $sources.each((_, source) => {
      const type = $(source).attr('type');
      if (type) sourceTypes.push(type);
    });

    pictures.push({
      hasImgFallback: $img.length > 0,
      sourceCount: $sources.length,
      imgSrc: $img.attr('src'),
      sourceTypes,
      ...($img.length === 0 && { firstSource: $sources.toArray().flatMap((source) => srcsetUrls(source.attribs['srcset']))[0] }),
    });
  });

  return pictures;
}

/**
 * Result of fetching a URL with redirect tracking
 */
export interface RedirectResult {
  /** Final URL after all redirects */
  finalUrl: string;
  /** HTTP status code of final response */
  statusCode: number;
  /** Number of redirects followed */
  redirectCount: number;
  /** Chain of URLs followed */
  chain: string[];
}

/**
 * Fetch URL with redirect tracking (no auto-follow)
 * @param url - URL to check
 * @param timeout - Request timeout in milliseconds (default: 10000)
 * @param maxRedirects - Maximum redirects to follow (default: 5)
 * @returns RedirectResult with final URL and redirect chain
 */
export async function fetchUrlWithRedirects(
  url: string,
  timeout = 10000,
  maxRedirects = 5,
  signal?: AbortSignal
): Promise<RedirectResult> {
  const chain: string[] = [url];
  let currentUrl = url;
  let redirectCount = 0;

  while (redirectCount < maxRedirects) {
    throwIfAborted(signal);
    const request = requestSignal(timeout, signal);

    try {
      const response = await netFetch(currentUrl, {
        method: 'HEAD',
        signal: request.signal,
        headers: {
          'User-Agent': getUserAgent(),
        },
        redirect: 'manual', // Don't auto-follow redirects
      });

      request.dispose();

      // Check for redirect status codes
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (location) {
          // Resolve relative redirect URLs
          const nextUrl = new URL(location, currentUrl).href;
          chain.push(nextUrl);
          currentUrl = nextUrl;
          redirectCount++;
          continue;
        }
      }

      // Not a redirect or no location header
      return {
        finalUrl: currentUrl,
        statusCode: response.status,
        redirectCount,
        chain,
      };
    } catch (error) {
      request.dispose();
      rethrowIfAborted(error, signal);
      // Return current state on error
      return {
        finalUrl: currentUrl,
        statusCode: 0, // Network error
        redirectCount,
        chain,
      };
    }
  }

  // Max redirects reached
  return {
    finalUrl: currentUrl,
    statusCode: 0, // Treat as error
    redirectCount,
    chain,
  };
}

/**
 * The document's base URL: its first `<base href>` resolved against the URL
 * that served it, as a browser does (WHATWG HTML, "document base URL").
 * Only http(s) results count; anything else falls back to the final URL.
 */
export function documentBaseUrl($: CheerioAPI, finalUrl: string): string {
  const href = $('base[href]').first().attr('href');
  if (href === undefined) return finalUrl;
  try {
    const resolved = new URL(href.trim(), finalUrl);
    return resolved.protocol === 'http:' || resolved.protocol === 'https:' ? resolved.href : finalUrl;
  } catch {
    return finalUrl;
  }
}

/** Options for {@link createAuditContext} */
export interface AuditContextOptions {
  /**
   * The host, port included, links must have to count as internal: the crawl's own,
   * which may differ from the page's when the crawl did not follow a start
   * URL that redirected elsewhere. Defaults to the final URL's host.
   */
  originHost?: string;
  /** In a crawl that covers more hosts than that one: whether links to this host are internal */
  isInternalHost?: (host: string) => boolean;
}

/** A URL's host with its port, or '' when it does not parse */
function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}

/** Whether two hostnames are one name and its `www.` form (a trailing dot ignored) */
function wwwTwins(a: string, b: string): boolean {
  const bare = (host: string) => host.toLowerCase().replace(/\.$/, '').replace(/^www\./, '');
  return a !== '' && b !== '' && bare(a) === bare(b);
}

/** Every list a context keeps of what its document holds */
export function documentLists($: CheerioAPI, baseUrl: string, internalHosts: { has(host: string): boolean }) {
  const readers = listReaders($, baseUrl, internalHosts);
  return {
    ...readers.anchors(),
    images: readers.images(),
    files: readers.files(),
    specialLinks: readers.specialLinks(),
    figures: readers.figures(),
    inlineSvgs: readers.inlineSvgs(),
    pictureElements: readers.pictureElements(),
  };
}

/** The same lists, each read when it is asked for */
export function listReaders($: CheerioAPI, baseUrl: string, internalHosts: { has(host: string): boolean }) {
  return {
    anchors: () => extractLinks($, baseUrl, internalHosts),
    images: () => extractImages($, baseUrl),
    files: () => [...linkedFiles($, baseUrl), ...namedImages($, baseUrl)],
    specialLinks: () => extractSpecialLinks($),
    figures: () => extractFigures($, baseUrl),
    inlineSvgs: () => extractInlineSvgs($),
    pictureElements: () => extractPictureElements($),
  };
}

/**
 * Build full AuditContext from fetch result
 * @param url - The URL that was fetched (the requested URL)
 * @param fetchResult - Result from fetchPage
 * @param cwv - Optional Core Web Vitals metrics
 * @returns Complete AuditContext object
 */
export function createAuditContext(
  url: string,
  fetchResult: FetchResult,
  cwv: CoreWebVitals = {},
  options: AuditContextOptions = {}
): AuditContext {
  const { html, $, headers, statusCode, responseTime, cookies, redirectChain, encoding, receivedBytes } = fetchResult;
  // Relative references resolve where the page was served from, after
  // redirects and any <base href>, as a browser resolves them
  const finalUrl = fetchResult.finalUrl ?? redirectChain?.at(-1)?.url ?? url;
  const baseUrl = documentBaseUrl($, finalUrl);
  let originHost = options.originHost;
  if (originHost === undefined) {
    try {
      originHost = new URL(finalUrl).host;
    } catch {
      originHost = '';
    }
  }
  // Internal links are on the crawl's host, or the page's own. A page that
  // redirected to that host's `www.` form or bare name is still the site's,
  // so links to its own host count too, as when they resolved against the
  // requested URL
  const internalHosts = new Set([originHost]);
  const servedHost = hostOf(finalUrl);
  if (servedHost && servedHost !== originHost && wwwTwins(servedHost, originHost)) internalHosts.add(servedHost);
  const { isInternalHost } = options;
  const lists = documentLists(
    $,
    baseUrl,
    isInternalHost ? { has: (host) => internalHosts.has(host) || isInternalHost(host) } : internalHosts
  );

  return {
    url,
    ...(finalUrl !== url && { finalUrl }),
    ...(baseUrl !== finalUrl && { baseUrl }),
    html,
    $,
    headers,
    statusCode,
    responseTime,
    cwv,
    ...lists,
    ...(encoding && { encoding }),
    ...(receivedBytes !== undefined && { receivedBytes }),
    // Passed through as-is: undefined means unknown, [] means none were set.
    ...(cookies !== undefined && { cookies }),
    // Only present when the caller asked fetchPage to track redirects; the
    // redirect rules treat its absence as unmeasured rather than "no hops".
    ...(redirectChain !== undefined && { redirectChain }),
    ...(isInternalHost && { isInternalHost }),
  };
}
