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
 *
 * The lists read from the document when the page was fetched (its links,
 * images, inline SVGs, …) are parked the same way. As objects they cost more
 * than the compressed page: 0.16 MB of heap for a 200 KB page with 460 inline
 * icons, 800 MB over a crawl of 5,000. A list read while the page is open
 * stays until it is released; one read outside that window, as the site graph
 * reads every page's links once, is held only as long as its reader holds it.
 */
import type { CheerioAPI } from 'cheerio';
import { gunzipSync } from 'node:zlib';
import type { AuditContext } from '../types.js';
import { gzipExact } from '../shared/gzip-exact.js';
import { indexSelections } from '../pages/page-document.js';
import { parseHtml } from '../pages/parse-html.js';

/** One document kept compressed, with what was decoded from it while open */
interface ParkedDocument {
  gz: Buffer;
  /** UTF-16 when the text held a lone surrogate, which UTF-8 cannot carry */
  encoding: 'utf8' | 'utf16le';
  html?: string;
  dom?: CheerioAPI;
}

/** The fields of a page that list what its document holds */
const LIST_FIELDS = ['links', 'images', 'files', 'invalidLinks', 'specialLinks', 'figures', 'inlineSvgs', 'pictureElements'] as const;
type ListField = (typeof LIST_FIELDS)[number];

/** A list with fewer entries stays as it is: compressed, it would save little */
const PACK_LIST_FROM = 8;

/** One list kept compressed, with what was decoded from it */
interface ParkedList {
  gz: Buffer;
  /** Held while the page is open */
  items?: unknown[];
  /** Outside that window: the list, while a reader still holds it */
  lent?: WeakRef<unknown[]>;
}

interface ParkState {
  source: ParkedDocument;
  rendered?: ParkedDocument;
  lists: ParkedList[];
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
  return { gz: gzipExact(Buffer.from(html, encoding)), encoding };
}

function textOf(document: ParkedDocument): string {
  return (document.html ??= gunzipSync(document.gz).toString(document.encoding));
}

function domOf(document: ParkedDocument, state: ParkState): CheerioAPI {
  if (!document.dom) {
    document.dom = indexSelections(parseHtml(textOf(document)));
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

function listOf(list: ParkedList, state: ParkState): unknown[] {
  const known = list.items ?? list.lent?.deref();
  const items = known ?? (JSON.parse(gunzipSync(list.gz).toString('utf8')) as unknown[]);
  if (state.open) list.items = items;
  else if (!known) list.lent = new WeakRef(items);
  return items;
}

/** Replace a list with a getter over its compressed form; assigning it makes it a plain field again */
function parkList(context: AuditContext, key: ListField, state: ParkState): void {
  // Partial contexts (tests, a URL that never answered) may lack the list
  const items: unknown[] | undefined = context[key];
  if (!items || items.length < PACK_LIST_FROM) return;
  const list: ParkedList = { gz: gzipExact(JSON.stringify(items)), ...(state.open && { items }) };
  state.lists.push(list);
  Object.defineProperty(context, key, {
    get: () => listOf(list, state),
    set: (value: unknown) => Object.defineProperty(context, key, { value, writable: true, enumerable: true, configurable: true }),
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
  const state: ParkState = { source: pack(context.html), lists: [], open: keepOpen };
  if (context.renderedHtml !== undefined) state.rendered = pack(context.renderedHtml);
  if (keepOpen) {
    state.source.html = context.html;
    state.source.dom = indexSelections(context.$);
  }
  parked.set(context, state);
  defineParked(context, 'html', '$', state.source, state);
  if (state.rendered) defineParked(context, 'renderedHtml', 'rendered$', state.rendered, state);
  for (const key of LIST_FIELDS) parkList(context, key, state);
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
  for (const list of state.lists) list.items = undefined;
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

/** Bytes a parked page keeps for its HTML and lists, compressed; 0 for a page that is not parked */
export function parkedBytes(context: AuditContext): number {
  const state = parked.get(context);
  if (!state) return 0;
  const lists = state.lists.reduce((bytes, list) => bytes + list.gz.length, 0);
  return state.source.gz.length + (state.rendered?.gz.length ?? 0) + lists;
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
