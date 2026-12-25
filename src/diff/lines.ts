/**
 * A page as lines to compare: its HTML, one element a line, or the text a
 * visitor reads, one block a line.
 *
 * The HTML is cut from the source as it was served, never written anew:
 * joined together, the pieces are the source again. A minified page of one
 * line becomes as many lines as it has elements, so a changed word is found
 * where it stands, and each line knows its place in the original.
 */
import * as cheerio from 'cheerio';
import type { AnyNode, Element } from 'domhandler';
import { normalForm, plainText, type NoiseListener, type PieceType } from './noise.js';

export interface DiffLine {
  /** The source, exactly */
  raw: string;
  /** In the HTML the line of the file it starts on, in the text the block's number; from 1 */
  number: number;
  /** For text: the element it stands in, e.g. `h2` */
  tag?: string;
  pieces: Array<{ text: string; type: PieceType }>;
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

/** The text of a page's body as a reader meets it: a line for each block */
export function textLines(html: string): DiffLine[] {
  const $ = cheerio.load(html);
  const lines: DiffLine[] = [];
  let text = '';
  let tag = 'body';
  const flush = () => {
    const clean = text.replace(/\s+/g, ' ').trim();
    if (clean) lines.push({ raw: clean, number: lines.length + 1, tag, pieces: [{ text: clean, type: 'text' }] });
    text = '';
  };
  // A stack, not recursion: a page can nest deeper than the call stack
  type Step = AnyNode | { end: true; tag: string };
  const work: Step[] = [...($('body')[0]?.children ?? [])].reverse();
  while (work.length > 0) {
    const node = work.pop()!;
    if ('end' in node) {
      flush();
      tag = node.tag;
    } else if (node.type === 'text') text += node.data;
    else if (node.type === 'tag') {
      const { name, children } = node as Element;
      if (NO_TEXT.has(name)) continue;
      if (name === 'br') {
        flush();
        continue;
      }
      if (!INLINE.has(name)) {
        flush();
        work.push({ end: true, tag });
        tag = name;
      }
      for (let i = children.length - 1; i >= 0; i--) work.push(children[i]!);
    }
  }
  flush();
  return lines;
}

/** A line's normal form (see `noise.ts`): equal in two lines that differ by noise alone */
export function lineKey(line: DiffLine, note?: NoiseListener): string {
  if (line.tag !== undefined) return plainText(line.raw, note);
  const parts = line.pieces.map((piece) => normalForm(piece.text, piece.type, note));
  return parts.join('').trim();
}
