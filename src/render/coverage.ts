/**
 * How much of each script and stylesheet a page used during load.
 *
 * Read from Chromium's coverage, through Playwright or by the desktop app's
 * own render over the DevTools protocol. Only the per-resource
 * totals travel on: a page's script sources are large and nothing downstream
 * needs them.
 */

import type { ResourceCoverage } from '../types.js';
import { consentNamedIn } from '../pages/consent-code.js';
import { minifiableChars } from './minify-estimate.js';

export type { CodeCoverage, ResourceCoverage } from '../types.js';

interface V8Range {
  startOffset: number;
  endOffset: number;
  count: number;
}

/**
 * Unused characters in a script from V8 block coverage.
 *
 * Ranges nest: a function's range holds its blocks' ranges, and a character's
 * state is the count of the innermost range around it. Sorted outer-first, a
 * stack of open ranges walks the script once.
 */
export function unusedFromBlockCoverage(functions: Array<{ ranges: V8Range[] }>): number {
  const ranges = functions
    .flatMap((f) => f.ranges)
    .sort((a, b) => a.startOffset - b.startOffset || b.endOffset - a.endOffset);
  let unused = 0;
  let position = 0;
  const open: V8Range[] = [];
  const credit = (range: V8Range, from: number, to: number) => {
    if (range.count === 0 && to > from) unused += to - from;
  };
  for (const range of ranges) {
    while (open.length > 0 && open[open.length - 1].endOffset <= range.startOffset) {
      const done = open.pop()!;
      credit(done, position, done.endOffset);
      position = Math.max(position, done.endOffset);
    }
    if (open.length > 0) credit(open[open.length - 1], position, range.startOffset);
    position = Math.max(position, range.startOffset);
    open.push(range);
  }
  while (open.length > 0) {
    const done = open.pop()!;
    credit(done, position, done.endOffset);
    position = Math.max(position, done.endOffset);
  }
  return unused;
}

/** Characters of a stylesheet no rule on the page matched */
export function unusedFromCssRanges(text: string, ranges: Array<{ start: number; end: number }>): number {
  const sorted = [...ranges].sort((a, b) => a.start - b.start);
  let used = 0;
  let reached = 0;
  for (const range of sorted) {
    const start = Math.max(range.start, reached);
    if (range.end > start) used += range.end - start;
    reached = Math.max(reached, range.end);
  }
  return Math.max(0, text.length - used);
}

/**
 * One script's usage, or nothing for a script the page has inline: that is
 * reported under the page's own URL, and the rules are about files the
 * browser downloads.
 *
 * Minification, and whether the file names a cookie banner, are judged here,
 * while its text is in memory, and only the answers travel on: a crawl keeps every page until its rules have run.
 */
export function jsUsage(url: string, source: string, functions: Array<{ ranges: V8Range[] }>, pageUrl: string): ResourceCoverage[] {
  if (!url || url === pageUrl) return [];
  const consent = consentNamedIn(source);
  return [{ url, totalBytes: source.length, unusedBytes: unusedFromBlockCoverage(functions), ...minifiable(source, 'js'), ...sourceMapOf(source), ...(consent !== undefined && { consent }) }];
}

/** One stylesheet's usage; `ranges` are the parts a rule on the page matched */
export function cssUsage(url: string, text: string, ranges: Array<{ start: number; end: number }>, pageUrl: string): ResourceCoverage[] {
  if (!url || url === pageUrl) return [];
  return [{ url, totalBytes: text.length, unusedBytes: unusedFromCssRanges(text, ranges), ...minifiable(text, 'css') }];
}

/** How far from its end a script's source map comment is looked for: the comment is on the last line, before at most a wrapper's few */
const TAIL = 4000;

/** The map a script's `//# sourceMappingURL=` comment names */
function sourceMapOf(source: string): { sourceMap?: string } {
  // An inline map can be megabytes long: its start is the comment
  const inline = source.lastIndexOf('\n//# sourceMappingURL=data:');
  if (inline !== -1 && !source.slice(inline + 1).trimEnd().includes('\n')) return { sourceMap: 'data:' };
  const named = [...source.slice(-TAIL).matchAll(/(?:^|[\n;}])[ \t]*\/\/[#@][ \t]*sourceMappingURL=([^\s'"]+)[ \t]*$/gm)].at(-1)?.[1];
  return named ? { sourceMap: named } : {};
}

/** The minification estimate for one file, left out when the file is too large to read */
function minifiable(text: string, kind: 'js' | 'css'): { minifiableBytes?: number } {
  const chars = minifiableChars(text, kind);
  return chars === null ? {} : { minifiableBytes: chars };
}
