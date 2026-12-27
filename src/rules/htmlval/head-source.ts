/**
 * Readers for the document source of <head>.
 *
 * Cheerio parses with parse5, which repairs the tree the way a browser does: a
 * <div> written in <head> closes the head and lands in <body>, a second <head>
 * is dropped, and <noscript> content becomes text. Checks for those mistakes
 * have to read the source, because the parsed tree no longer contains them.
 */

import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import type { AuditContext, RuleResult } from '../../types.js';
import { scanSource, type SourceTag } from './source-scanner.js';
import { parseHtml } from '../../pages/parse-html.js';

/**
 * Source with comments, attribute values and raw-text content (script,
 * style, textarea, title, template) blanked, offsets kept. See
 * `source-scanner.ts`, which the body-structure rule reads too.
 */
function stripInert(html: string): string {
  return scanSource(html).masked;
}

const HEAD_START = /<head(?=[\s/>])[^>]*>/gi;

/** Number of <head> start tags in the source */
export function countHeadStartTags(html: string): number {
  return stripInert(html).match(HEAD_START)?.length ?? 0;
}

/**
 * The source between the first <head> start tag and the first </head> (or
 * <body>, when </head> is omitted). Comments, attribute values and raw-text
 * content are blanked, so markup quoted inside them never counts.
 *
 * @returns The head source, or null when the document has no <head> tag
 */
export function headSource(html: string): string | null {
  const source = stripInert(html);
  HEAD_START.lastIndex = 0;
  const start = HEAD_START.exec(source);
  if (!start) return null;
  const from = start.index + start[0].length;
  const rest = source.slice(from);
  const end = rest.search(/<\/head\s*>|<body(?=[\s/>])/i);
  return end === -1 ? rest : rest.slice(0, end);
}

/** Lowercased names of the start tags in a fragment of source, in order */
export function startTags(source: string): string[] {
  return [...source.matchAll(/<([a-zA-Z][\w-]*)/g)].map((match) => match[1].toLowerCase());
}

/** The inner source of each <noscript> in a fragment */
export function noscriptBodies(source: string): string[] {
  return [...source.matchAll(/<noscript\b[^>]*>([\s\S]*?)<\/noscript\s*>/gi)].map((match) => match[1]);
}

/** A fragment with its <noscript> blocks removed */
export function withoutNoscript(source: string): string {
  return source.replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript\s*>/gi, '');
}

// ---------------------------------------------------------------------------
// The head as a browser builds it, read once per page from the source.
//
// The WHATWG parser ("in head" insertion mode) keeps reading <head> only while
// it meets the eight elements allowed there (title, meta, script, style, link,
// base, noscript, template). Any other element, or any text that is not
// whitespace, closes the head early, and everything after it, the tags still
// written before </head> included, becomes part of <body>. Google documents
// the same effect: it stops reading the head at the first invalid element
// (Google Search Central, "Use valid HTML elements in the <head>").
//
// Rules ask two questions of a page here. Which tags were *written* in the
// head (from <head> up to </head> or <body>, plus any metadata written between
// </head> and <body>, which the parser still puts in the head)? That is head
// membership, by source offset, because the parsed tree has already moved the
// late ones. And did something close the head early, and which tags came
// after it?
// ---------------------------------------------------------------------------


/**
 * The elements the parser keeps in <head> (WHATWG HTML, "in head" insertion
 * mode): the eight allowed there, plus three obsolete ones (noframes,
 * basefont, bgsound) that are not allowed but do not close it either
 */
const HEAD_CONTENT = new Set([
  'title',
  'meta',
  'script',
  'style',
  'link',
  'base',
  'noscript',
  'template',
  'noframes',
  'basefont',
  'bgsound',
]);

/** Tags that neither belong to the head's content nor close it */
const STRUCTURE = new Set(['html', 'head']);

/**
 * The elements the parser still puts in <head> when they are written between
 * </head> and <body> (WHATWG HTML, "after head" insertion mode). <noscript>
 * is not one of them: there it starts the body.
 */
const AFTER_HEAD_CONTENT = new Set([
  'base',
  'basefont',
  'bgsound',
  'link',
  'meta',
  'noframes',
  'script',
  'style',
  'template',
  'title',
]);

/** End tags that start the body when written after </head> */
const AFTER_HEAD_CLOSERS = new Set(['body', 'html', 'br']);

/** A start tag written in the head source, with its attributes */
export interface HeadTag {
  /** Lowercased element name */
  name: string;
  /** Offset of its `<` in the original source */
  start: number;
  /** Attributes, names lowercased, first occurrence kept, entities decoded */
  attrs: Record<string, string>;
}

/** What closed the head before </head> */
export interface HeadBreak {
  /** Offset in the original source */
  offset: number;
  /** 1-based source line */
  line: number;
  /** The element (`<div>`) or text (`text "}"`) that closed it */
  closedBy: string;
}

export interface HeadLayout {
  /** Whether the source writes a <head> start tag */
  written: boolean;
  /** Offset where the head source ends: <body>, the first body content (after </head> too), or the end */
  end: number;
  /** What closed a written head early, or null; a head with no </head> or <body> to close it simply ends */
  headBreak: HeadBreak | null;
  /** Head-content start tags written in the head source, outside <noscript> content */
  tags: HeadTag[];
  /** Other elements written in the head source, deduplicated, in order */
  strayElements: string[];
  /** og:* and twitter:* meta tags written after the head source */
  bodyShareTags: HeadTag[];
}

const ENTITIES: Record<string, string> = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' };

function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, ref: string) => {
    if (ref[0] === '#') {
      const code = ref[1] === 'x' || ref[1] === 'X' ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[ref.toLowerCase()] ?? whole;
  });
}

/** Attributes of one start tag's source text */
function attributesOf(tagSource: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const inner = tagSource.replace(/^<[a-zA-Z][\w:-]*/, '').replace(/\/?>$/, '');
  for (const match of inner.matchAll(/([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) {
    const name = match[1].toLowerCase();
    if (name in attrs) continue;
    attrs[name] = decodeEntities(match[2] ?? match[3] ?? match[4] ?? '');
  }
  return attrs;
}

/**
 * The first character in a run of text that is not HTML whitespace (tab, line
 * feed, form feed, carriage return, space), ignoring doctypes. A no-break
 * space, a byte order mark or a vertical tab is text to the parser and closes
 * the head, though JavaScript's `\s` would skip it.
 */
function firstText(masked: string, from: number, to: number): number {
  const segment = masked.slice(from, to).replace(/<[!?][^>]*>/g, (m) => ' '.repeat(m.length));
  const index = segment.search(/[^\t\n\f\r ]/);
  return index === -1 ? -1 : from + index;
}

/**
 * How a text break is named: its first words, up to the next tag or line, or
 * the code point of a character that shows nothing
 */
function textBreak(html: string, offset: number): string {
  const words = html.slice(offset, offset + 24).split(/[<\n]/)[0].replace(/[\t\f\r ]+$/, '');
  if (/\S/.test(words)) return `text "${words}"`;
  return `character U+${html.codePointAt(offset)!.toString(16).toUpperCase().padStart(4, '0')}`;
}

/** The og:* or twitter:* key a meta tag declares, lowercased, or null */
export function shareKey(tag: HeadTag): string | null {
  if (tag.name !== 'meta') return null;
  const key = (tag.attrs['property'] ?? tag.attrs['name'] ?? '').trim().toLowerCase();
  return /^(?:og|twitter):/.test(key) ? key : null;
}

const relTokens = (tag: HeadTag) => (tag.attrs['rel'] ?? '').toLowerCase().split(/\s+/);

/** `<link rel="canonical">` */
export const isCanonicalTag = (tag: HeadTag): boolean => tag.name === 'link' && relTokens(tag).includes('canonical');

/** `<link rel="alternate" hreflang>` */
export const isHreflangTag = (tag: HeadTag): boolean =>
  tag.name === 'link' && relTokens(tag).includes('alternate') && 'hreflang' in tag.attrs;

/** A robots meta tag, for all crawlers or a named one */
export const isRobotsTag = (tag: HeadTag): boolean =>
  tag.name === 'meta' && ['robots', 'googlebot', 'bingbot'].includes((tag.attrs['name'] ?? '').trim().toLowerCase());

/** An og:* or twitter:* meta tag with this key */
export const isShareTag =
  (key: string) =>
  (tag: HeadTag): boolean =>
    shareKey(tag) === key;

/**
 * Where the head source ends when it has a </head>. Metadata written between
 * </head> and <body> is still parsed into <head>, so the head runs on over
 * those tags, whitespace and comments, and ends at <body>, at any other
 * element, or at text.
 */
function endAfterHeadClose(masked: string, tags: SourceTag[], closeIndex: number): number {
  let cursor = tags[closeIndex].end;
  for (const tag of tags.slice(closeIndex + 1)) {
    const text = firstText(masked, cursor, tag.start);
    if (text !== -1) return text;
    const startsBody = tag.closing
      ? AFTER_HEAD_CLOSERS.has(tag.name)
      : !AFTER_HEAD_CONTENT.has(tag.name) && !STRUCTURE.has(tag.name);
    if (startsBody) return tag.start;
    cursor = tag.end;
  }
  const text = firstText(masked, cursor, masked.length);
  return text === -1 ? masked.length : text;
}

export function scanHead(html: string): HeadLayout {
  const { masked, tags } = scanSource(html);
  const headTag = tags.find((tag) => !tag.closing && tag.name === 'head');
  const htmlTag = tags.find((tag) => !tag.closing && tag.name === 'html');
  const start = headTag ? headTag.end : htmlTag ? htmlTag.end : 0;
  const closeIndex = tags.findIndex(
    (tag) => tag.start >= start && ((tag.closing && tag.name === 'head') || (!tag.closing && tag.name === 'body'))
  );
  const closer = closeIndex === -1 ? undefined : tags[closeIndex];
  let end = !closer ? html.length : closer.closing ? endAfterHeadClose(masked, tags, closeIndex) : closer.start;

  const layout: HeadLayout = { written: !!headTag, end, headBreak: null, tags: [], strayElements: [], bodyShareTags: [] };
  const breakAt = (offset: number, closedBy: string) => {
    if (!layout.headBreak) layout.headBreak = { offset, line: html.slice(0, offset).split('\n').length, closedBy };
  };

  let cursor = start;
  let noscript = 0;
  for (const tag of tags) {
    if (tag.start < start) continue;
    if (tag.start >= end) break;
    if (noscript === 0) {
      const text = firstText(masked, cursor, tag.start);
      if (text !== -1) breakAt(text, textBreak(html, text));
    }
    cursor = tag.end;
    if (tag.closing) {
      if (tag.name === 'noscript' && noscript > 0) noscript--;
      continue;
    }
    // With scripting on, <noscript> content in the head is text: neither
    // elements nor a break (the common <noscript><img> tracking pixel)
    if (noscript > 0) continue;
    if (HEAD_CONTENT.has(tag.name)) {
      layout.tags.push({ name: tag.name, start: tag.start, attrs: attributesOf(html.slice(tag.start, tag.end)) });
      if (tag.name === 'noscript' && !/\/\s*>$/.test(html.slice(tag.start, tag.end))) noscript++;
      continue;
    }
    if (STRUCTURE.has(tag.name)) continue;
    breakAt(tag.start, `<${tag.name}>`);
    if (!layout.strayElements.includes(tag.name)) layout.strayElements.push(tag.name);
  }
  if (noscript === 0 && !layout.headBreak) {
    const text = firstText(masked, cursor, end);
    if (text !== -1) breakAt(text, textBreak(html, text));
  }

  // A head that is not written, or written with neither </head> nor <body>
  // (both are optional), has no tag to close it: the body simply starts at its
  // first content, and nothing about that is a mistake
  if ((!layout.written || !closer) && layout.headBreak) {
    end = layout.headBreak.offset;
    layout.end = end;
    layout.headBreak = null;
    layout.strayElements = [];
    layout.tags = layout.tags.filter((tag) => tag.start < end);
  }

  noscript = 0;
  for (const tag of tags) {
    if (tag.start < end) continue;
    if (tag.name === 'noscript') {
      if (tag.closing) noscript = Math.max(0, noscript - 1);
      else noscript++;
      continue;
    }
    if (tag.closing || noscript > 0 || tag.name !== 'meta') continue;
    const meta: HeadTag = { name: 'meta', start: tag.start, attrs: attributesOf(html.slice(tag.start, tag.end)) };
    if (shareKey(meta)) layout.bodyShareTags.push(meta);
  }
  return layout;
}

interface PageHead {
  html: string;
  layout: HeadLayout;
  head$?: CheerioAPI;
}

/** One scan per page, shared by every rule that asks */
const pages = new WeakMap<object, PageHead>();

function pageHead(context: Pick<AuditContext, 'html' | '$'>): PageHead {
  const known = pages.get(context.$);
  if (known && known.html === context.html) return known;
  const page: PageHead = { html: context.html, layout: scanHead(context.html) };
  pages.set(context.$, page);
  return page;
}

/** The page's head layout, scanned once */
export function headLayout(context: Pick<AuditContext, 'html' | '$'>): HeadLayout {
  return pageHead(context).layout;
}

/**
 * A Cheerio document of the head source alone: every tag written before the
 * head's end, late ones included, and nothing written in the body. Rules that
 * must count only head tags (Open Graph, Twitter cards) query this instead of
 * `context.$`, which finds a tag anywhere in the document.
 */
export function headTags$(context: Pick<AuditContext, 'html' | '$'>): CheerioAPI {
  const page = pageHead(context);
  page.head$ ??= parseHtml(context.html.slice(0, page.layout.end));
  return page.head$;
}

/**
 * The parsed `<name>` elements that sit outside <head>, split by where they
 * were written. A tag written in the head source after something closed the
 * head early is parsed into <body> although its author put it in the head;
 * `htmlval-invalid-head` carries the penalty for that, so rules judging
 * position should not charge it again. The parser moves such tags in source
 * order, ahead of everything written in the body itself, so they are the
 * first of the elements outside <head>.
 */
export function outsideHead(
  context: Pick<AuditContext, 'html' | '$'>,
  name: 'meta' | 'link' | 'title'
): { movedFromHead: Element[]; writtenInBody: Element[] } {
  const { $ } = context;
  const outside = $(name)
    .toArray()
    .filter((el) => $(el).closest('head').length === 0);
  const { headBreak, tags } = headLayout(context);
  const moved = headBreak ? tags.filter((tag) => tag.name === name && tag.start > headBreak.offset).length : 0;
  return { movedFromHead: outside.slice(0, moved), writtenInBody: outside.slice(moved) };
}

/** The note a position rule adds for elements a head break moved into <body> */
export function movedFromHeadNote(context: Pick<AuditContext, 'html' | '$'>, count: number, element: string): string {
  const headBreak = headLayout(context).headBreak;
  const where = headBreak ? `after ${headBreak.closedBy} on line ${headBreak.line}` : 'after the head was closed';
  return `${count} ${element} written in <head> ${where} ${count === 1 ? 'is' : 'are'} parsed as part of <body>; htmlval-invalid-head reports that break, so ${count === 1 ? 'it is' : 'they are'} not counted here`;
}

/** Whether an og:* or twitter:* tag with this key is written in <body> */
export function sharedInBody(context: Pick<AuditContext, 'html' | '$'>, key: string): boolean {
  return headLayout(context).bodyShareTags.some(isShareTag(key));
}

/**
 * Wrap a rule so its result carries a note when the element it reads is
 * written after something that closed the head early. The verdict stays the
 * rule's own: `htmlval-invalid-head` carries the penalty for the break, and
 * these notes only say why that rule failed.
 */
export function withHeadBreakNote<R extends { run: (context: AuditContext) => RuleResult | Promise<RuleResult> }>(
  rule: R,
  matches: (tag: HeadTag) => boolean,
  element: string
): R {
  return {
    ...rule,
    run: async (context: AuditContext) => {
      const result = await rule.run(context);
      const { headBreak, tags } = headLayout(context);
      if (!headBreak || !tags.some((tag) => tag.start > headBreak.offset && matches(tag))) return result;
      return {
        ...result,
        details: {
          ...result.details,
          afterHeadBreak: `The ${element} is written after ${headBreak.closedBy} on line ${headBreak.line}, which closes <head> early, so browsers and search engines read it as part of <body>; htmlval-invalid-head reports the break`,
        },
      };
    },
  };
}
