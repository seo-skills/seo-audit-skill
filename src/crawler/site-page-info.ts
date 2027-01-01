/**
 * What the site graph keeps of a crawled page, so the page itself can be let go.
 */
import type { FetchResult } from './fetcher.js';
import type { AuditContext, NotHtmlAnswer, UrlObservation, SitePageInfo } from '../types.js';
import { summarizeSchemaNodes } from '../rules/schema/utils.js';
import { pageKindFrom } from '../rules/content/page-kind.js';
import { extractMainContent, mainContentWithout, countWords } from '../rules/content/utils/text-extractor.js';
import { stripUserinfo, baseUrlOf } from './url-filter.js';
import { DOCUMENT_TITLE } from '../rules/document-title.js';
import { visibleText } from '../rules/a11y/visible-text.js';
import type { UrlInfo } from '../net/url-service.js';
import { createHash } from 'node:crypto';
import { readCanonical, isNoindex, isNofollow, isPaginatedPage } from '../pages/indexability.js';
import { MIN_SHINGLES, shingleText } from '../site/near-duplicates.js';
import { bodyText as visibleBodyText } from '../rules/content/utils/visible-text.js';
import { mainContentHash } from '../site/stable-text.js';
import { fileSize } from './html-answer.js';
import { isBotProtection } from '../pages/bot-protection.js';
import type { PageRenderResult, CrawledPage } from './crawl-types.js';
import { parseHtml } from '../pages/parse-html.js';
import { lacksLegalTexts } from '../rules/eeat/legal-texts.js';
import { schemaTypesOf } from '../structured-data/read.js';
import { hreflangCodesOf, modifiedDayOf } from '../pages/page-says.js';

/**
 * Put a render's results on a page's context: the rendered DOM, diagnostics,
 * assets and probes. The one place both the single-page and crawl paths do
 * it, so a field the renderer returns cannot be dropped by one of them.
 */
export function applyRender(context: AuditContext, render: PageRenderResult): void {
  if (render.html) {
    context.renderedHtml = render.html;
    context.rendered$ = parseHtml(render.html);
    if (render.finalUrl) context.renderedUrl = render.finalUrl;
    if (render.statusCode) context.renderedStatus = render.statusCode;
  }
  if (render.diagnostics) context.renderDiagnostics = render.diagnostics;
  if (render.assets) context.assets = render.assets;
  if (render.resourceLedger) context.resourceLedger = render.resourceLedger;
  if (render.probes) context.probes = render.probes;
  if (render.mobileProbes) context.mobileProbes = render.mobileProbes;
  if (render.coverage) context.coverage = render.coverage;
  if (render.problem) context.renderProblem = render.problem;
}

/** A context with no document: for a URL that gave no page */
export function emptyContext(url: string): AuditContext {
  return {
    url,
    html: '',
    $: parseHtml(''),
    headers: {},
    statusCode: 0,
    responseTime: 0,
    cwv: {},
    links: [],
    images: [],
    invalidLinks: [],
    specialLinks: [],
    figures: [],
    inlineSvgs: [],
    pictureElements: [],
  };
}

/** What is kept of an answer that is a file, on a context with no document */
export function fileContext(context: AuditContext, answer: FetchResult): AuditContext {
  const { html, headers, statusCode, responseTime, finalUrl, redirectChain } = answer;
  return { ...context, html, headers, statusCode, responseTime, ...(finalUrl !== undefined && { finalUrl }), ...(redirectChain && { redirectChain }) };
}

/** The files of a crawl as its coverage names them */
export function notHtmlAnswers(files: readonly CrawledPage[]): NotHtmlAnswer[] {
  return files.map(({ url, context }) => ({
    url: stripUserinfo(url),
    contentType: context.headers['content-type'] ?? null,
    sizeBytes: fileSize(context.headers, context.html),
  }));
}

/** The response headers an observation keeps */
export function headerFields(headers: Record<string, string> | undefined): Pick<UrlObservation, 'xRobotsTag' | 'link'> {
  return {
    ...(headers?.['x-robots-tag'] !== undefined && { xRobotsTag: headers['x-robots-tag'] }),
    ...(headers?.['link'] !== undefined && { link: headers['link'] }),
  };
}

/** A request service answer, as an observation */
export function observationOf(info: UrlInfo): UrlObservation {
  return {
    status: info.status,
    ...(info.location !== undefined && { location: info.location }),
    ...(info.failure !== undefined && { failure: info.failure }),
    ...(info.rateLimited && { rateLimited: true }),
    ...headerFields(info.headers),
  };
}

/**
 * Distil one crawled page into its SitePageInfo record.
 *
 * Exported so a stored crawl or a test can build the same records the
 * crawler does.
 *
 * Parses only what is already in memory (`context.$`, headers) — no new
 * fetches. Errored pages carry an empty context, so parsing them yields the
 * defaults with `statusCode: 0`.
 */
export function buildSitePageInfo(
  page: Pick<CrawledPage, 'url' | 'context' | 'rateLimited' | 'redirectLoop' | 'offHost' | 'notHtml'>,
  disallowed: boolean
): SitePageInfo {
  // A loop has no page. It keeps the status its first hop answered (a 3xx),
  // never 0, which the sitemap rules read as a fetch that timed out. A
  // redirect off the host is kept the same way: the page is another site's
  if (page.redirectLoop || page.offHost) {
    const statusCode = page.context.redirectChain?.[0]?.statusCode ?? 0;
    return {
      statusCode,
      noindex: false,
      nofollow: false,
      disallowed,
      hreflangOut: {},
      ...(page.redirectLoop ? { redirectLoop: true } : { offHost: true }),
    };
  }

  // A file answered, and holds nothing a page has
  if (page.notHtml) {
    const { statusCode, headers, html } = page.context;
    const sizeBytes = fileSize(headers, html);
    return { statusCode, noindex: false, nofollow: false, disallowed, hreflangOut: {}, notHtml: true, ...(sizeBytes !== null && { sizeBytes }) };
  }

  const { $, headers, statusCode } = page.context;

  const info: SitePageInfo = {
    statusCode,
    noindex: false,
    nofollow: false,
    disallowed,
    hreflangOut: {},
    ...(page.rateLimited && { rateLimited: true }),
    ...(isBotProtection(page.context) && { botProtected: true }),
  };

  // One classifier for every reader of indexability: the score caps, these
  // records and the cross-page checks built on them.
  const page$ = {
    $,
    headers,
    url: page.url,
    ...(page.context.finalUrl !== undefined && { finalUrl: page.context.finalUrl }),
    ...(page.context.baseUrl !== undefined && { baseUrl: page.context.baseUrl }),
  };
  const canonical = readCanonical(page$);
  if (canonical !== undefined) info.canonical = canonical;
  info.noindex = isNoindex(page$);
  info.nofollow = isNofollow(page$);
  if (isPaginatedPage(page$)) info.isPaginated = true;

  $('link[rel="alternate"][hreflang]').each((_, el) => {
    const code = $(el).attr('hreflang')?.trim();
    const href = $(el).attr('href');
    if (!code || !href) return;
    try {
      info.hreflangOut[code] = new URL(href, baseUrlOf(page.context)).href;
    } catch {
      // An unresolvable hreflang target is a per-page finding, not recorded here.
    }
  });

  const h1 = visibleText($('h1').first().text());
  if (h1) info.h1 = h1;

  const title = visibleText($(DOCUMENT_TITLE).first().text().replace(/\s+/g, ' '));
  if (title) info.title = title;
  const mainContent = extractMainContent($);
  info.wordCount = countWords(mainContent);

  // What the cross-page duplicate checks compare, computed once per page
  // while the parsed document is still in memory.
  const description = $('meta[name="description" i]').first().attr('content')?.trim();
  if (description) info.description = description;
  const ogTitle = $('meta[property="og:title" i]').first().attr('content')?.trim();
  if (ogTitle) info.ogTitle = ogTitle;
  const ogDescription = $('meta[property="og:description" i]').first().attr('content')?.trim();
  if (ogDescription) info.ogDescription = ogDescription;
  const twitterTitle = $('meta[name="twitter:title" i], meta[property="twitter:title" i]').first().attr('content')?.trim();
  if (twitterTitle) info.twitterTitle = twitterTitle;
  const twitterDescription = $('meta[name="twitter:description" i], meta[property="twitter:description" i]').first().attr('content')?.trim();
  if (twitterDescription) info.twitterDescription = twitterDescription;
  const bodyText = visibleBodyText($);
  if (bodyText.length >= 50) info.contentHash = createHash('md5').update(bodyText).digest('hex');
  const main = mainContent.replace(/\s+/g, ' ').trim();
  if (main.length >= 100) {
    // The choices of a form (time zones, currencies) are nobody's text, and are the same in every language
    const choices = $('option').length > 0 ? 'select, datalist' : '';
    info.shingles = shingleText(choices ? mainContentWithout($, choices) : main);
    // A page that is hardly more than code is compared by its code alone
    const prose = $('pre').length > 0 ? shingleText(mainContentWithout($, `pre${choices && `, ${choices}`}`)) : undefined;
    if (prose && prose.length >= MIN_SHINGLES) info.proseShingles = prose;
  }
  const mainHash = mainContentHash(main);
  if (mainHash) info.mainHash = mainHash;
  if (page.context.html) info.sizeBytes = Buffer.byteLength(page.context.html, 'utf8');
  const lang = $('html').attr('lang')?.trim();
  if (lang) info.lang = lang;

  const schemaNodes = summarizeSchemaNodes($);
  info.pageKind = pageKindFrom(
    schemaNodes.flatMap((node) => node.types),
    page.url
  );
  if (schemaNodes.length > 0) info.schemaNodes = schemaNodes;
  info.schemaTypes = schemaTypesOf($, baseUrlOf(page.context));
  info.hreflangCodes = hreflangCodesOf($, headers);
  info.modifiedOn = modifiedDayOf($);
  const lacking = lacksLegalTexts(page.context, main);
  if (lacking) info.lacksLegalTexts = lacking;

  return info;
}
