/**
 * What is inside one stored page: its images and its structured data, read
 * from the HTML the audit kept. The dashboard and the desktop app both ask
 * here, so nothing of a page is parsed in a window.
 */
import * as cheerio from 'cheerio';
import { documentBaseUrl, extractImages } from '../crawler/fetcher.js';
import { missingHtml, readStoredPage, spellings, type PageDocument } from '../diff/stored.js';
import type { AuditsDatabase } from '../storage/audits-db/index.js';
import type { HtmlRemovalReason } from '../storage/html-store.js';
import { getPageByUrl } from '../storage/audits-db/pages.js';
import { parseHtml } from '../pages/parse-html.js';

export interface PageImage {
  /** Resolved as a browser does */
  src: string;
  /** Its alt text; null when it has no alt attribute, empty when that is empty */
  alt: string | null;
  /** The width and height attributes, as written */
  width: string | null;
  height: string | null;
  lazy: boolean;
}

/** One thing the page describes: a JSON-LD node, or an element with `itemscope` or `typeof` */
export interface StructuredItem {
  format: 'json-ld' | 'microdata' | 'rdfa';
  /** `Product`, or several; empty when it names none */
  types: string[];
  /** Its own properties by name, in the order they are written */
  fields: string[];
  /** JSON-LD: the node as written, indented and cut at {@link MAX_SOURCE} characters */
  source: string | null;
  /** Why a JSON-LD script could not be read; then it has no types and no fields */
  error: string | null;
}

/** `GET /api/audits/:id/page/contents`, and the desktop app's `db:page-contents` */
export interface PageContentsDto {
  url: string;
  document: PageDocument;
  /** False when the HTML is not there; `message` says why. Not the same as a page without images. */
  stored: boolean;
  message: string | null;
  removed: HtmlRemovalReason | null;
  images: {
    total: number;
    /** Images whose data is in the HTML itself: counted, not listed */
    inline: number;
    rows: PageImage[];
  };
  structured: { total: number; rows: StructuredItem[] };
}

const MAX_IMAGES = 2000;
const MAX_ITEMS = 300;
const MAX_SOURCE = 20_000;

/** Null when there is no such audit */
export function getPageContents(db: AuditsDatabase, auditId: string, url: string, document: PageDocument = 'source'): PageContentsDto | null {
  const audit = db.getAudit(auditId);
  if (!audit) return null;
  const stored = readStoredPage(db, auditId, url, document);
  if (!stored) {
    return {
      url,
      document,
      stored: false,
      message: missingHtml(db, auditId, url, document),
      removed: db.html.status(auditId).removedReason,
      images: { total: 0, inline: 0, rows: [] },
      structured: { total: 0, rows: [] },
    };
  }
  const page = spellings(url).map((form) => getPageByUrl(db.getDb(), audit.id, form)).find(Boolean);
  const $ = parseHtml(stored.html);
  // The list the checks and the crawl's image count are made from
  const images = extractImages($, documentBaseUrl($, page?.finalUrl ?? stored.url));
  const items = structuredItems($);
  return {
    url: stored.url,
    document,
    stored: true,
    message: null,
    removed: null,
    images: {
      total: images.length,
      inline: $('img[src^="data:"]').length,
      rows: images.slice(0, MAX_IMAGES).map(({ src, alt, hasAlt, width, height, isLazyLoaded }) => ({
        src: src.slice(0, 2000),
        alt: hasAlt ? alt.slice(0, 1000) : null,
        width: width ?? null,
        height: height ?? null,
        lazy: isLazyLoaded,
      })),
    },
    structured: { total: items.length, rows: items.slice(0, MAX_ITEMS) },
  };
}

/** `https://schema.org/Product` as people say it */
const shortType = (type: string): string => type.replace(/^https?:\/\/(?:www\.)?schema\.org\//i, '').replace(/^schema:/i, '');
const words = (text: string | undefined): string[] => (text ?? '').split(/\s+/).filter(Boolean);

function structuredItems($: cheerio.CheerioAPI): StructuredItem[] {
  const items: StructuredItem[] = [];
  $('script[type="application/ld+json"]').each((_, element) => {
    const text = ($(element).html() ?? '').trim();
    if (!text) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      items.push({ format: 'json-ld', types: [], fields: [], source: text.slice(0, MAX_SOURCE), error: error instanceof Error ? error.message : 'It is not valid JSON.' });
      return;
    }
    for (const node of nodesOf(parsed)) {
      const type = node['@type'];
      items.push({
        format: 'json-ld',
        types: (Array.isArray(type) ? type : [type]).filter((one): one is string => typeof one === 'string').map(shortType),
        fields: Object.keys(node).filter((key) => !key.startsWith('@')),
        source: JSON.stringify(node, null, 2).slice(0, MAX_SOURCE),
        error: null,
      });
    }
  });
  const marked = (format: 'microdata' | 'rdfa', scope: string, property: string, typeOf: string) =>
    $(`[${scope}]:not([${property}])`).each((_, element) => {
      const $el = $(element);
      const fields = $el
        .find(`[${property}]`)
        .filter((_, field) => $(field).parent().closest(`[${scope}]`).is($el))
        .map((_, field) => words($(field).attr(property)))
        .get();
      items.push({ format, types: words($el.attr(typeOf)).map(shortType), fields: [...new Set(fields)], source: null, error: null });
    });
  marked('microdata', 'itemscope', 'itemprop', 'itemtype');
  marked('rdfa', 'typeof', 'property', 'typeof');
  return items;
}

/** The nodes of a JSON-LD document: of a list, and of a `@graph`, each its own */
function nodesOf(data: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(data)) return data.flatMap(nodesOf);
  if (typeof data !== 'object' || data === null) return [];
  const node = data as Record<string, unknown>;
  if (!Array.isArray(node['@graph'])) return [node];
  const { '@graph': graph, '@context': _, ...rest } = node;
  return [...(rest['@type'] ? [rest] : []), ...nodesOf(graph)];
}
