/**
 * Parked pages.
 *
 * A crawl keeps every page until scoring ends, and a parsed page (cheerio
 * over parse5) costs about 9 MB of heap for a 400 KB document: a crawl of
 * 1,800 such pages needed 14 GB. Once the crawl has read what it needs from a
 * page (its links, its canonical, its annotations), the page is parked: its
 * HTML is kept gzipped, about 0.2 MB, and the parsed document is dropped.
 *
 * `html`, `$`, `renderedHtml` and `rendered$` become getters on the context.
 * The first read decompresses and parses, as the fetch did, and keeps the
 * result until {@link releasePage}. The scoring worker opens a page, runs its
 * rules and releases it, so only the pages being scored hold a document. A
 * reader outside that window still gets a correct page, at the cost of one
 * parse, and is counted (see {@link parkCounters}).
 *
 * parse5 stays the parser: rules that read `<head>` as a browser builds it
 * depend on its tree repair. The document parsed for scoring remembers what each
 * selector found (see `page-document.ts`).
 */
import * as cheerio from 'cheerio';
import type { CheerioAPI } from 'cheerio';
import { gunzipSync, gzipSync } from 'node:zlib';
import type { AuditContext } from '../types.js';
import { indexSelections } from '../page-document.js';

/** One document kept compressed, with what was decoded from it while open */
interface ParkedDocument {
  gz: Buffer;
  /** UTF-16 when the text held a lone surrogate, which UTF-8 cannot carry */
  encoding: 'utf8' | 'utf16le';
  html?: string;
  dom?: CheerioAPI;
}

interface ParkState {
  source: ParkedDocument;
  rendered?: ParkedDocument;
  /** Between `openPage` and `releasePage` */
  open: boolean;
}

const parked = new WeakMap<AuditContext, ParkState>();

/** Parses of parked pages since the last reset, and those made while the page was not open */
const counters = { parses: 0, outsideWindow: 0 };

/** A surrogate half without its partner */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

function pack(html: string): ParkedDocument {
  const encoding = LONE_SURROGATE.test(html) ? 'utf16le' : 'utf8';
  return { gz: gzipSync(Buffer.from(html, encoding), { level: 1 }), encoding };
}

function textOf(document: ParkedDocument): string {
  return (document.html ??= gunzipSync(document.gz).toString(document.encoding));
}

function domOf(document: ParkedDocument, state: ParkState): CheerioAPI {
  if (!document.dom) {
    document.dom = indexSelections(cheerio.load(textOf(document)));
    counters.parses++;
    if (!state.open) counters.outsideWindow++;
  }
  return document.dom;
}

/**
 * Replace a pair of fields with getters over `document`. Assigning either one
 * turns it back into a plain field, so a writer we did not foresee still
 * reads back what it wrote.
 */
function defineParked(
  context: AuditContext,
  htmlKey: 'html' | 'renderedHtml',
  domKey: '$' | 'rendered$',
  document: ParkedDocument,
  state: ParkState
): void {
  const plain = (key: string) => (value: unknown) =>
    Object.defineProperty(context, key, { value, writable: true, enumerable: true, configurable: true });
  Object.defineProperty(context, htmlKey, {
    get: () => textOf(document),
    set: plain(htmlKey),
    enumerable: true,
    configurable: true,
  });
  Object.defineProperty(context, domKey, {
    get: () => domOf(document, state),
    set: plain(domKey),
    enumerable: true,
    configurable: true,
  });
}

/**
 * Keep a page's HTML (and its rendered HTML, when it has one) gzipped and
 * drop its parsed documents. Rules read the page as before; see the module
 * comment. Parking a page twice does nothing.
 *
 * With `keepOpen` the document already parsed stays in place until
 * `releasePage`, for a page about to be scored.
 */
export function parkPage(context: AuditContext, { keepOpen = false }: { keepOpen?: boolean } = {}): void {
  if (parked.has(context)) return;
  const state: ParkState = { source: pack(context.html), open: keepOpen };
  if (context.renderedHtml !== undefined) state.rendered = pack(context.renderedHtml);
  if (keepOpen) {
    state.source.html = context.html;
    state.source.dom = indexSelections(context.$);
  }
  parked.set(context, state);
  defineParked(context, 'html', '$', state.source, state);
  if (state.rendered) defineParked(context, 'renderedHtml', 'rendered$', state.rendered, state);
}

/** Mark a parked page as being scored: parsing it now is expected */
export function openPage(context: AuditContext): void {
  const state = parked.get(context);
  if (state) state.open = true;
}

/**
 * Drop what was decoded and parsed from a parked page. It stays readable:
 * the next read decodes and parses again. Does nothing to a page that was
 * never parked.
 */
export function releasePage(context: AuditContext): void {
  const state = parked.get(context);
  if (!state) return;
  state.open = false;
  for (const document of [state.source, state.rendered]) {
    if (!document) continue;
    document.html = undefined;
    document.dom = undefined;
  }
}

/** Whether the page is parked */
export function isParked(context: AuditContext): boolean {
  return parked.has(context);
}

/** Whether a parked page holds a parsed document right now */
export function holdsDocument(context: AuditContext): boolean {
  const state = parked.get(context);
  return !!state && (state.source.dom !== undefined || state.rendered?.dom !== undefined);
}

/** Bytes a parked page keeps for its HTML, compressed; 0 for a page that is not parked */
export function parkedBytes(context: AuditContext): number {
  const state = parked.get(context);
  return state ? state.source.gz.length + (state.rendered?.gz.length ?? 0) : 0;
}

/**
 * How many times parked pages were parsed again since the last reset, and
 * how many of those happened while the page was not being scored. Process
 * wide, for tests and benchmarks.
 */
export function parkCounters(): { parses: number; outsideWindow: number } {
  return { ...counters };
}

export function resetParkCounters(): void {
  counters.parses = 0;
  counters.outsideWindow = 0;
}
