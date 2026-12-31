/**
 * Whether two versions of a page's HTML are one page, as `seomator diff --html`
 * judges it: no line differs by more than what every build or request changes.
 *
 * For a comparison of whole crawls, where a diff of each page would take
 * minutes. It reads the lines in pairs and stops at the first that differs.
 * That is enough unless a tool generated the style sheet: its rules and class
 * names move with every build, and only the diff itself can match them.
 *
 * Stricter than the diff in one thing. A time that moved ("3 minutes ago") is
 * noise to a reader, and still can change what a check reads: a word count, how
 * old the page is. Two versions that differ in one are not called the same.
 */
import { htmlLines, lineKey, type DiffLine } from './lines.js';
import type { NoiseKind } from './noise.js';
import { diffPages } from './page-diff.js';

const GENERATED_SHEET = /<style\s[^>]*\bdata-(?:styled|emotion)\b/i;

/** Whether only the diff itself can tell: far slower than the rest */
export const needsDiff = (before: string, after: string): boolean => before !== after && (GENERATED_SHEET.test(before) || GENERATED_SHEET.test(after));

export function samePage(before: string, after: string): boolean {
  if (before === after) return true;
  if (needsDiff(before, after)) {
    const { changed, noise } = diffPages(before, after, { view: 'html', context: 0, maxRows: 1 });
    return !changed && noise.kinds.timestamp === undefined;
  }
  const [old, now] = [written(before), written(after)];
  return old.length === now.length && old.every((line, i) => line.raw === now[i]!.raw || sameLine(line, now[i]!));
}

const written = (html: string): DiffLine[] => htmlLines(html).filter((line) => line.raw.trim() !== '');

function sameLine(before: DiffLine, after: DiffLine): boolean {
  const times: string[][] = [[], []];
  const key = (line: DiffLine, side: 0 | 1) => lineKey(line, (kind: NoiseKind, value) => void (kind === 'timestamp' && times[side]!.push(value)));
  return key(before, 0) === key(after, 1) && times[0]!.join('\n') === times[1]!.join('\n');
}
