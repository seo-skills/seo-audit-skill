/**
 * What changed between two audits about the site as a whole: the lines of
 * robots.txt, and the URLs its sitemaps list.
 */
import type Database from 'better-sqlite3';
import type { DiffLine, RobotsChange, SiteChanges, SitemapChange, SitemapUrls } from './crawl-diff-model.js';
import { getSiteFiles, type StoredSiteFiles } from './site-files.js';

/** Unchanged lines shown around a change */
const CONTEXT = 3;
/** Line pairs compared at most; past it the changed part is shown as removed, then added */
const MAX_CELLS = 4_000_000;

const linesOf = (text: string): string[] => {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
};

/** Every line of both texts, in order, each as kept, removed or added */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = linesOf(before);
  const b = linesOf(after);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;

  const out: DiffLine[] = [];
  const same = (i: number, j: number) => out.push({ kind: 'same', text: a[i]!, before: i + 1, after: j + 1 });
  const removed = (i: number) => out.push({ kind: 'removed', text: a[i]!, before: i + 1, after: null });
  const added = (j: number) => out.push({ kind: 'added', text: b[j]!, before: null, after: j + 1 });

  for (let i = 0; i < start; i++) same(i, i);
  const [endA, endB] = [a.length - end, b.length - end];
  const [rows, cols] = [endA - start, endB - start];
  let [i, j] = [start, start];
  if (rows * cols <= MAX_CELLS) {
    // Longest common run of lines from each pair of positions to the end
    const width = cols + 1;
    const longest = new Uint32Array((rows + 1) * width);
    for (let r = rows - 1; r >= 0; r--) {
      for (let c = cols - 1; c >= 0; c--) {
        longest[r * width + c] =
          a[start + r] === b[start + c]
            ? longest[(r + 1) * width + c + 1]! + 1
            : Math.max(longest[(r + 1) * width + c]!, longest[r * width + c + 1]!);
      }
    }
    while (i < endA && j < endB) {
      if (a[i] === b[j]) same(i++, j++);
      else if (longest[(i + 1 - start) * width + (j - start)]! >= longest[(i - start) * width + (j + 1 - start)]!) removed(i++);
      else added(j++);
    }
  }
  while (i < endA) removed(i++);
  while (j < endB) added(j++);
  for (let k = 0; k < end; k++) same(endA + k, endB + k);
  return out;
}

/** The changed lines with a few around them; what is left out is one `skipped` line */
function withContext(lines: readonly DiffLine[]): DiffLine[] {
  const keep = new Uint8Array(lines.length);
  lines.forEach((line, i) => {
    if (line.kind !== 'same') keep.fill(1, Math.max(0, i - CONTEXT), i + CONTEXT + 1);
  });
  const out: DiffLine[] = [];
  for (let i = 0; i < lines.length; ) {
    if (keep[i]) {
      out.push(lines[i++]!);
      continue;
    }
    const from = i;
    while (i < lines.length && !keep[i]) i++;
    out.push({ kind: 'skipped', text: String(i - from), before: null, after: null });
  }
  return out;
}

const NOT_STORED = 'robots.txt and sitemaps were not stored with one of the audits';

function robotsChange(was: StoredSiteFiles | null, now: StoredSiteFiles | null): RobotsChange {
  const none = { lines: [], linesAdded: 0, linesRemoved: 0 };
  if (!was || !now) return { state: 'not-compared', why: NOT_STORED, ...none };
  for (const [side, { robots }] of [['later', now], ['earlier', was]] as const) {
    if (robots.outcome === 'error') {
      return { state: 'not-compared', why: `the ${side} crawl could not read it (${robots.problem ?? `HTTP ${robots.status}`})`, ...none };
    }
  }
  if (was.robots.outcome === 'absent' && now.robots.outcome === 'absent') return { state: 'absent', ...none };
  if (was.robots.hash !== null && was.robots.hash === now.robots.hash) return { state: 'same', ...none };
  const lines = diffLines(was.robots.content ?? '', now.robots.content ?? '');
  const count = (kind: DiffLine['kind']) => lines.filter((line) => line.kind === kind).length;
  const [linesAdded, linesRemoved] = [count('added'), count('removed')];
  const state = was.robots.outcome === 'absent' ? 'added' : now.robots.outcome === 'absent' ? 'removed' : 'changed';
  const cut = was.robots.truncated || now.robots.truncated;
  if (state === 'changed' && linesAdded + linesRemoved === 0) {
    // Another hash and the same lines: line endings, or past where a long file was cut
    return cut ? { state, why: 'it differs past the first 512 K characters, which is all that is stored', ...none } : { state: 'same', ...none };
  }
  return { state, ...(cut && { why: 'only the first 512 K characters are stored and compared' }), lines: withContext(lines), linesAdded, linesRemoved };
}

function sitemapChange(was: StoredSiteFiles | null, now: StoredSiteFiles | null, limit: number): SitemapChange {
  if (!was || !now) {
    const none: SitemapUrls = { total: 0, urls: [] };
    return { state: 'not-compared', why: NOT_STORED, before: was?.sitemap.total ?? null, after: now?.sitemap.total ?? null, added: none, removed: none };
  }
  // A URL is only known to be missing from a list that was read in full
  const missingFrom = (from: StoredSiteFiles, there: StoredSiteFiles, side: string): SitemapUrls => {
    const listed = new Set(there.sitemap.urls);
    const urls = [...new Set(from.sitemap.urls)].filter((url) => !listed.has(url));
    const whole = there.sitemap.complete && !there.sitemap.truncated;
    return {
      total: urls.length,
      urls: urls.slice(0, limit),
      ...(!whole && urls.length > 0 && { uncertain: `the ${side} crawl did not read every sitemap URL, so some may have been listed there` }),
    };
  };
  return {
    state: 'compared',
    before: was.sitemap.total,
    after: now.sitemap.total,
    added: missingFrom(now, was, 'earlier'),
    removed: missingFrom(was, now, 'later'),
  };
}

/**
 * @param limit - Most sitemap URLs listed as added, and as removed; the totals are always whole
 */
export function getSiteChanges(db: Database.Database, currentAuditId: number, previousAuditId: number, limit = 100): SiteChanges {
  const now = getSiteFiles(db, currentAuditId);
  const was = getSiteFiles(db, previousAuditId);
  return { robots: robotsChange(was, now), sitemap: sitemapChange(was, now, limit) };
}
