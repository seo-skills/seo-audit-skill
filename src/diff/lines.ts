/**
 * A page as lines to compare: its HTML, one element a line, or the text a
 * visitor reads, one block a line.
 *
 * The HTML is cut from the source as it was served, never written anew:
 * joined together, the pieces are the source again. A minified page of one
 * line becomes as many lines as it has elements, so a changed word is found
 * where it stands, and each line knows its place in the original.
 */
import type { AnyNode, Element } from 'domhandler';
import type { GeneratedNames } from './generated-names.js';
import { normalForm, plainText, type NoiseListener, type PieceType } from './noise.js';
import { parseHtml } from '../pages/parse-html.js';

export interface DiffLine {
  /** The source, exactly */
  raw: string;
  /** In the HTML the line of the file it starts on, in the text the block's number; from 1 */
  number: number;
  /** For text: the element it stands in, e.g. `h2` */
  tag?: string;
  pieces: Array<{ text: string; type: PieceType }>;
  /** For text: what kind of block it is */
  block?: TextBlock;
  /** For text: the links in it, in order; absent when there are none */
  links?: TextLink[];
  /** For HTML: the generated names of its document, where the page tells them */
  generated?: GeneratedNames;
  /** For HTML: stands in a generated style that the other page has at another place (see `moved-styles.ts`) */
  moved?: true;
  /** Its normal form, once `lineKey` has worked it out */
  key?: string;
}

/**
 * What a block of text is, by the nearest element that says so:
 * - `list-item`, `table-cell`, `quote`: text in one, also inside a `<p>` or `<div>` of its own
 * - `image`: an image's alternative text
 * - `code`: a `<pre>`
 * - `link`: a block of no other kind that is one link from end to end
 * - `text`: anything else, such as loose text in a `<div>`
 */
export type BlockKind = 'heading' | 'paragraph' | 'list-item' | 'table-cell' | 'quote' | 'code' | 'image' | 'link' | 'text';

/** A block's kind and its place in the list or table it stands in */
export interface TextBlock {
  kind: BlockKind;
  /** Of a heading: 1 to 6 */
  level?: number;
  /** On every block inside a list item, whatever its kind */
  list?: {
    ordered: boolean;
    /** 1 for a list that is in no other */
    depth: number;
    /** The number in front of an ordered item */
    number?: number;
    /** The item's first block: the one that gets the bullet or number */
    first: boolean;
  };
  /** On every block inside a table cell. Cells with one `table` and `row` are one row. All from 1. */
  table?: { table: number; row: number; column: number; header: boolean };
  /** Of an image: its address, absolute where the page's address is known */
  src?: string;
}

/** A link in a block: `from` to `to` are characters of the block's text */
export interface TextLink {
  from: number;
  to: number;
  /** Absolute where the page's address is known, else as written */
  href: string;
}

/** Elements whose content is not markup */
const RAW_TEXT = /^(?:script|style|textarea)$/;
/** Where a long script or JSON text is cut: after a statement, a brace, or a comma before a key or an object */
const SCRIPT_CUT = /[;{}](?=[^;{}])|,(?=\s*(?:\\*["'{[]))|\n/g;

/** End of the tag that starts at `from`: past its `>`, minding quoted values */
function tagEnd(html: string, from: number): number {
  let quote = '';
  for (let i = from + 1; i < html.length; i++) {
    const char = html[i]!;
    if (quote) {
      if (char === quote) quote = '';
    } else if ((char === '"' || char === "'") && html[i - 1] === '=') quote = char;
    else if (char === '>') return i + 1;
  }
  return html.length;
}

/** The HTML cut into lines; see the module comment */
export function htmlLines(html: string): DiffLine[] {
  const lines: DiffLine[] = [];
  let number = 1;
  let line: DiffLine | undefined;
  /** The element the current line opened and did not close */
  let opened: string | undefined;

  const add = (text: string, type: PieceType, start: boolean) => {
    if (text === '') return;
    if (start || !line) lines.push((line = { raw: '', number, pieces: [] }));
    // The number is of the line's first visible character
    if (line.raw.trim() === '') {
      const lead = /^\s*/.exec(text)![0];
      line.number = number + (lead.split('\n').length - 1);
    }
    line.raw += text;
    line.pieces.push({ text, type });
    for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) number++;
  };

  let at = 0;
  while (at < html.length) {
    const open = html.indexOf('<', at);
    const textEnd = open === -1 ? html.length : open;
    if (textEnd > at) add(html.slice(at, textEnd), 'text', false);
    if (open === -1) break;
    at = open;

    if (html.startsWith('<!--', at)) {
      const close = html.indexOf('-->', at + 4);
      const end = close === -1 ? html.length : close + 3;
      add(html.slice(at, end), 'comment', true);
      opened = undefined;
      at = end;
      continue;
    }
    const name = /^<(\/?)([a-zA-Z][^\s/>]*)/.exec(html.slice(at, at + 80));
    if (!name && html[at + 1] !== '!' && html[at + 1] !== '?') {
      // A bare `<` in text
      add('<', 'text', false);
      at++;
      continue;
    }
    const end = tagEnd(html, at);
    const tag = html.slice(at, end);
    at = end;
    const element = name?.[2]!.toLowerCase();
    if (name?.[1] === '/') {
      // An element's end stays on the line that opened it
      add(tag, 'tag', opened !== element);
      opened = undefined;
      continue;
    }
    add(tag, 'tag', true);
    opened = element;
    if (!element || !RAW_TEXT.test(element) || tag.endsWith('/>')) continue;

    const rest = new RegExp(`</${element}`, 'gi');
    rest.lastIndex = at;
    const close = rest.exec(html)?.index ?? html.length;
    const body = html.slice(at, close);
    at = close;
    const type: PieceType = element === 'style' ? 'style' : element === 'textarea' ? 'text' : /ld\+json/i.test(tag) ? 'data' : 'script';
    if (type === 'text' || body.length <= 160) {
      add(body, type, false);
      continue;
    }
    let from = 0;
    SCRIPT_CUT.lastIndex = 0;
    for (let cut = SCRIPT_CUT.exec(body); cut; cut = SCRIPT_CUT.exec(body)) {
      const to = cut.index + cut[0].length;
      add(body.slice(from, to), type, from > 0);
      from = to;
    }
    add(body.slice(from), type, from > 0);
    opened = undefined;
  }
  return lines.filter((one) => one.raw !== '');
}

const NO_TEXT = new Set(['script', 'style', 'noscript', 'template', 'svg', 'head', 'iframe', 'object', 'textarea', 'select']);
const INLINE = new Set(
  'a abbr acronym b bdi bdo big cite code data del dfn em font i img input ins kbd label mark meter output picture progress q rp rt ruby s samp small source span strike strong sub sup time tt u var wbr'.split(' ')
);

export interface TextOptions {
  /** The page's address, to resolve links by */
  url?: string;
  /** Give each image with an alternative text a block of its own. Default false. */
  images?: boolean;
}

/** Longest address kept: a `data:` link can hold a whole file */
const MAX_HREF = 2000;

/** Makes a page's addresses absolute, by its `<base>` and its own address */
function resolver(url: string | undefined, base: string | undefined): (href: string) => string {
  const absolute = (href: string, from: string | undefined): string | undefined => {
    try {
      return new URL(href, from).href;
    } catch {
      return undefined;
    }
  };
  const root = (base !== undefined && absolute(base.trim(), url)) || url;
  const known = new Map<string, string>();
  return (href) => {
    let full = known.get(href);
    if (full === undefined) known.set(href, (full = (absolute(href.trim(), root) ?? href.trim()).slice(0, MAX_HREF)));
    return full;
  };
}

/** Where the walk through a page stands: the elements around the text it reads */
interface Place {
  tag: string;
  href?: string;
  /** The nearest element that gives its text a kind */
  holder?: 'list-item' | 'table-cell' | 'quote' | 'code';
  list?: { ordered: boolean; depth: number; next: number };
  item?: { ordered: boolean; depth: number; number?: number; begun: boolean };
  table?: { table: number; row: number; column: number };
  cell?: { table: number; row: number; column: number; header: boolean };
}

/** The place inside a block element, which may count up the list or table around it */
function enter({ name, attribs }: Element, from: Place, tables: { count: number }): Place {
  const at: Place = { ...from, tag: name };
  switch (name) {
    case 'ul':
    case 'ol':
    case 'menu': {
      const start = Number.parseInt(attribs.start ?? '', 10);
      at.list = { ordered: name === 'ol', depth: (from.list?.depth ?? 0) + 1, next: Number.isNaN(start) ? 1 : start };
      break;
    }
    case 'li': {
      const list = from.list ?? { ordered: false, depth: 1, next: 1 };
      const value = Number.parseInt(attribs.value ?? '', 10);
      if (!Number.isNaN(value)) list.next = value;
      at.item = { ordered: list.ordered, depth: list.depth, begun: false, ...(list.ordered && { number: list.next }) };
      list.next++;
      at.holder = 'list-item';
      break;
    }
    case 'table':
      at.table = { table: ++tables.count, row: 0, column: 0 };
      break;
    case 'tr':
      if (from.table) {
        from.table.row++;
        from.table.column = 0;
      }
      break;
    case 'td':
    case 'th':
      if (from.table) at.cell = { table: from.table.table, row: from.table.row, column: ++from.table.column, header: name === 'th' };
      at.holder = 'table-cell';
      break;
    case 'blockquote':
      at.holder = 'quote';
      break;
    case 'pre':
      at.holder = 'code';
      break;
  }
  return at;
}

/** The text of a page's body as a reader meets it: a line for each block */
export function textLines(html: string, options: TextOptions = {}): DiffLine[] {
  const $ = parseHtml(html);
  const resolve = resolver(options.url, $('base[href]').first().attr('href'));
  const tables = { count: 0 };
  const lines: DiffLine[] = [];
  /** The block being read, in runs of one link or none */
  let runs: Array<{ text: string; href?: string }> = [];
  /** Images met inside it: they follow its text */
  let images: Array<{ alt: string; src?: string; href?: string }> = [];
  let at: Place = { tag: 'body' };

  const add = (raw: string, links: TextLink[], image?: { src?: string }) => {
    const { item, cell } = at;
    const level = /^h([1-6])$/.exec(at.tag)?.[1];
    const whole = links.length === 1 && links[0]!.from === 0 && links[0]!.to === raw.length;
    const kind: BlockKind = image ? 'image' : level ? 'heading' : (at.holder ?? (at.tag === 'p' ? 'paragraph' : whole ? 'link' : 'text'));
    lines.push({
      raw,
      number: lines.length + 1,
      tag: image ? 'img' : at.tag,
      pieces: [{ text: raw, type: 'text' }],
      block: {
        kind,
        ...(kind === 'heading' && { level: Number(level) }),
        ...(item && { list: { ordered: item.ordered, depth: item.depth, ...(item.number !== undefined && { number: item.number }), first: !item.begun } }),
        ...(cell && { table: cell }),
        ...(image?.src && { src: image.src }),
      },
      ...(links.length > 0 && { links }),
    });
    if (item) item.begun = true;
  };
  const addImages = () => {
    for (const { alt, src, href } of images) add(alt, href === undefined ? [] : [{ from: 0, to: alt.length, href }], { ...(src && { src }) });
    images = [];
  };
  const flush = () => {
    // Spaces collapse across runs as they do on screen, and links keep their place
    const parts: string[] = [];
    const links: TextLink[] = [];
    let length = 0;
    let spaced = true;
    for (const { text, href } of runs) {
      let part = text.replace(/\s+/g, ' ');
      if (spaced && part.startsWith(' ')) part = part.slice(1);
      if (part === '') continue;
      const from = length + (part.startsWith(' ') ? 1 : 0);
      parts.push(part);
      length += part.length;
      spaced = part.endsWith(' ');
      const to = length - (spaced ? 1 : 0);
      if (href !== undefined && to > from) links.push({ from, to, href });
    }
    const clean = parts.join('').trimEnd();
    if (clean) add(clean, links);
    runs = [];
    if (images.length > 0) addImages();
  };

  // A stack, not recursion: a page can nest deeper than the call stack
  type Step = AnyNode | { end: 'block' | 'link'; to: Place };
  const work: Step[] = [...($('body')[0]?.children ?? [])].reverse();
  while (work.length > 0) {
    const node = work.pop()!;
    if ('end' in node) {
      if (node.end === 'block') flush();
      at = node.to;
    } else if (node.type === 'text') {
      const last = runs[runs.length - 1];
      if (last && last.href === at.href) last.text += node.data;
      else runs.push({ text: node.data, ...(at.href !== undefined && { href: at.href }) });
    } else if (node.type === 'tag') {
      const element = node as Element;
      const { name, children, attribs } = element;
      if (NO_TEXT.has(name)) continue;
      if (name === 'br') {
        flush();
        continue;
      }
      if (name === 'img' && options.images) {
        const alt = (attribs.alt ?? '').replace(/\s+/g, ' ').trim();
        if (alt) {
          const src = attribs.src?.trim();
          images.push({ alt, ...(src && !src.startsWith('data:') && { src: resolve(src) }), ...(at.href !== undefined && { href: at.href }) });
          if (runs.every((run) => run.text.trim() === '')) addImages();
        }
        continue;
      }
      if (name === 'a' && attribs.href !== undefined) {
        work.push({ end: 'link', to: at });
        at = { ...at, href: resolve(attribs.href) };
      } else if (!INLINE.has(name)) {
        flush();
        work.push({ end: 'block', to: at });
        at = enter(element, at, tables);
      }
      for (let i = children.length - 1; i >= 0; i--) work.push(children[i]!);
    }
  }
  flush();
  return lines;
}

/** A line's normal form (see `noise.ts`): equal in two lines that differ by noise alone */
export function lineKey(line: DiffLine, note?: NoiseListener): string {
  if (!note && line.key !== undefined) return line.key;
  return (line.key =
    line.tag !== undefined
      ? plainText(line.raw, note)
      : line.pieces
          .map((piece) => normalForm(piece.text, piece.type, note, line.generated))
          .join('')
          .trim());
}
