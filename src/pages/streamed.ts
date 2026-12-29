/**
 * Content that a page's own HTML streams in after the frame around it.
 *
 * React's server rendering sends a slow part of a page last, in a
 * `<div hidden id="S:0">`, and with it an inline script that puts it where a
 * `<template id="B:0">` keeps its place, instead of the "loading" markup there.
 * Every visitor with scripts on sees it, so a check that skips what is hidden
 * has to read the page with those parts in place.
 */
import type { CheerioAPI } from 'cheerio';
import type { AnyNode } from 'domhandler';
import { oncePerDocument } from './page-document.js';
import { parseHtml } from './parse-html.js';

/** `$RC("B:0","S:0")` fills a boundary, as `$RR` does once its styles are there; `$RS("S:1","P:1")` fills a gap in a part */
const MOVES = /\$R([CRS])\(\s*"([^"\\]*[BS]:[0-9a-f]+)"\s*,\s*"([^"\\]*[SP]:[0-9a-f]+)"/g;

/** The comments that open a boundary; `/$` closes the innermost */
const OPENS_BOUNDARY = new Set(['$', '$?', '$~', '$!']);

/**
 * The page with its streamed parts where their script puts them, and without
 * the markup they replace. A page with none is returned as it is; the document
 * passed in is never changed.
 */
export const withStreamedParts = oncePerDocument(($: CheerioAPI): CheerioAPI => {
  if ($('[hidden][id*="S:"]').length === 0) return $;
  const moves = $('script:not([src])')
    .toArray()
    .flatMap((script) => [...$(script).text().matchAll(MOVES)]);
  if (moves.length === 0) return $;

  const page = parseHtml($.html());
  const byId = new Map<string, AnyNode>();
  for (const el of page('[id*="S:"], [id*="B:"], [id*="P:"]').toArray()) byId.set(el.attribs['id']!, el);
  for (const [, kind, first, second] of moves) {
    const [partId, placeId] = kind === 'S' ? [first!, second!] : [second!, first!];
    const part = byId.get(partId);
    const place = byId.get(placeId);
    if (!part || !place) continue;
    if (kind !== 'S') for (const old of loadingMarkup(place)) page(old).remove();
    page(place).before(page(part).contents());
    page(place).remove();
    page(part).remove();
  }
  return page;
});

/** What stands between a boundary's `<template>` and the comment that closes it */
function loadingMarkup(place: AnyNode): AnyNode[] {
  const markup: AnyNode[] = [];
  let depth = 0;
  for (let at = place.next; at; at = at.next) {
    if (at.type === 'comment') {
      if (at.data === '/$' && depth-- === 0) return markup;
      if (OPENS_BOUNDARY.has(at.data)) depth++;
    }
    markup.push(at);
  }
  // No end: which markup it replaces is not known
  return [];
}
