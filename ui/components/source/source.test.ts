/** The source viewer: what it draws for each kind of block and change, its folds, search, steps and strip, and what it says when there is nothing to compare */
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { diffPages, pageLines, type PageDiffOptions } from '../../../src/diff/page-diff.js';
import type { DiffChange, DiffRow, PageVersion, StoredPageDiff } from '../../../electron/shared/ipc-types.js';
import { SourceViewer, type SourceSettings, type SourceView } from './PageSource.js';
import { onFind, takeFind } from './find-target.js';
import { markup } from './markup.js';
import {
  DRAWN,
  changeInView,
  changeOfRow,
  drawnPart,
  findMatches,
  heightAt,
  itemAt,
  lineParts,
  listItems,
  matchMarks,
  piecesOf,
  plainMessage,
  safeTarget,
  shortTarget,
  shownRows,
  stepChange,
  stripMarks,
} from './model.js';
import { shortDate } from './SourceTools.js';
import { whyMissing, type Source, type SourceContent, type SourceData } from './useSource.js';
import { readSourceAddress, writeSourceAddress } from './useSourceAddress.js';

const PAGE = 'https://x.test/a';
const settings: SourceSettings = { raw: false, query: '', renderedAs: 'html' };
const side = (auditId: string, day: number): StoredPageDiff['after'] => ({ auditId, startedAt: `2026-12-0${day}T00:00:00Z`, status: 'completed', url: PAGE, html: 'stored' });
const version = (auditId: string, day: number): PageVersion => ({ ...side(auditId, day), url: PAGE, hash: auditId, rawBytes: 10 });

interface Asked {
  view?: SourceView;
  versions?: PageVersion[];
  settings?: Partial<SourceSettings>;
  expanded?: boolean;
  rendered?: boolean;
  source?: Partial<Source>;
}

/** The viewer as it is first drawn */
function draw(content: SourceContent, rows: DiffRow[], { view = 'text', versions = [version('b', 2), version('a', 1)], expanded = true, rendered = false, source = {}, ...rest }: Asked = {}) {
  const as = view === 'text' ? 'text' : 'html';
  const comparing = content.kind === 'diff' || content.reason !== null;
  const data: SourceData = {
    query: { auditId: 'b', url: PAGE, compareAuditId: comparing ? 'a' : null, document: 'source', as, raw: false },
    versions,
    rendered,
    content,
    compared: comparing ? { auditId: 'a', startedAt: side('a', 1).startedAt } : null,
  };
  const state: Source = { data, error: null, serverGone: false, stale: false, loading: false, reload: () => {}, rows, total: rows.length, ...source };
  return renderToStaticMarkup(
    createElement(
      MemoryRouter,
      null,
      createElement(SourceViewer, { auditId: 'b', url: PAGE, source: state, view, comparing, expanded, settings: { ...settings, ...rest.settings }, onSettings: () => {}, onState: () => {} })
    )
  );
}
function compare(before: string, after: string, asked: Asked & { diff?: PageDiffOptions } = {}) {
  const view = asked.view === 'html' ? 'html' : 'text';
  const diff = diffPages(before, after, { view, rich: view === 'text', whole: true, addresses: { before: PAGE, after: PAGE }, ...asked.diff });
  const answer: StoredPageDiff = { url: PAGE, document: 'source', before: side('a', 1), after: side('b', 2), diff, unavailable: null };
  return { html: draw({ kind: 'diff', answer }, diff.hunks[0]!.rows, asked), diff };
}
function alone(html: string, asked: Asked = {}) {
  const page = { ...pageLines(html, { view: asked.view === 'html' ? 'html' : 'text', rich: true, address: PAGE }), auditId: 'b', url: PAGE, kind: 'source' as const, hash: '', rawBytes: 2048, storedBytes: 512 };
  return draw({ kind: 'page', page, startedAt: null, reason: null }, page.lines.map((after) => ({ type: 'same', after })), asked);
}
const filler = (from: number, n: number) => Array.from({ length: n }, (_, i) => `<p>Line ${from + i}</p>`).join('');

describe('a page alone', () => {
  it('has headings, lists, links, images, quotes, code and tables as what they are', () => {
    const html = alone(
      '<h1>Title</h1><h3>Part</h3><ul><li>One<ol start="4"><li>Deep</li></ol></li></ul><p>See <a href="/b">that</a></p><img alt="A cat" src="/cat.png"><blockquote>Said</blockquote><pre>x = 1</pre><table><tr><th>Plan</th></tr></table>'
    );
    for (const kind of ['is-heading is-h1', 'is-heading is-h3', 'is-list-item is-in-list src-deep-1', 'src-deep-2', 'is-paragraph', 'is-image', 'is-quote', 'is-code', 'is-table-cell is-in-table is-row-start is-header']) expect(html).toContain(kind);
    expect(html).toContain('<span class="src-bullet">•</span>');
    expect(html).toContain('<span class="src-bullet">4.</span>');
    expect(html).toContain('<a href="https://x.test/b" target="_blank" rel="noopener noreferrer"');
    expect(html).toContain('title="https://x.test/cat.png"');
    expect(html).toMatch(/title="Stands in &lt;h1&gt;">h1</);
    expect(html).toContain('9 blocks of text · 2 KB, stored in 512 B');
    expect(html).toContain('Copy the whole HTML');
    // Nothing to step through, and no other side
    expect(html).not.toContain('Next change');
    expect(html).not.toContain('role="table"');
  });

  it('as HTML has line numbers and coloured markup', () => {
    const html = alone('<p class="a">Hi</p>\n<!-- note -->', { view: 'html' });
    expect(html).toContain('<span class="src-tag">&lt;p</span>');
    expect(html).toContain('<span class="src-attribute">class</span>');
    expect(html).toContain('<span class="src-value">&quot;a&quot;</span>');
    expect(html).toContain('<span class="src-comment">&lt;!-- note --&gt;</span>');
    expect(html).toContain('<span class="src-place" aria-hidden="true">2</span>');
  });

  it('as HTML numbers the parts of a line that is broken at its tags, and says that it is one line', () => {
    const html = alone('<!doctype html>\n<div><p>One</p><p>Two</p></div>\n<p>Last</p>', { view: 'html' });
    const places = [...html.matchAll(/<span class="src-place" aria-hidden="true"(?: title="([^"]+)")?>([^<]*)</g)].map(([, title, said]) => [said, title]);
    expect(places[0]).toEqual(['1', undefined]);
    expect(places.slice(1, 3)).toEqual([['2', undefined], ['2.2', 'Line 2, part 2']]);
    expect(places.at(-1)![0]).toMatch(/^3/);
    expect(new Set(places.map(([said]) => said)).size).toBe(places.length);
    expect(html).toContain('The file has 3 lines. A long line is shown in parts');
    expect(alone('<p>One</p>\n<p>Two</p>', { view: 'text' })).not.toContain('shown in parts');
  });

  it('as HTML has a column as wide as its longest line number', () => {
    const wide = (lines: number) => Number(alone('<br>\n'.repeat(lines), { view: 'html' }).match(/--src-place:(\d+)px/)![1]);
    // A mono figure of 11px is 6.6px wide
    for (const lines of [9, 12_345]) expect(wide(lines)).toBeGreaterThanOrEqual(String(lines).length * 6.6);
    const parts = alone(`${'\n'.repeat(1233)}${'<b>x</b>'.repeat(120)}`, { view: 'html' });
    const longest = Math.max(...[...parts.matchAll(/<span class="src-place"[^>]*>([^<]*)</g)].map(([, said]) => said!.length));
    expect(Number(parts.match(/--src-place:(\d+)px/)![1])).toBeGreaterThanOrEqual(longest * 6.6);
  });

  it('counts the parts on each side by itself, and leaves the number of the line as it is', () => {
    const cell = (line: number) => ({ line, text: 'x' });
    const rows: DiffRow[] = [
      { type: 'same', before: cell(1), after: cell(1) },
      { type: 'removed', before: cell(1) },
      { type: 'added', after: cell(1) },
      { type: 'added', after: cell(1) },
      { type: 'same', before: cell(2), after: cell(1) },
    ];
    expect(lineParts(rows)).toEqual({ split: true, letters: 3, of: [{ before: 1, after: 1 }, { before: 2 }, { after: 2 }, { after: 3 }, { before: 1, after: 4 }] });
    expect(lineParts(rows.slice(0, 1)).split).toBe(false);
  });

  it('says that no rendered page is stored on the tab, and that there is nothing to compare with', () => {
    const html = alone('<p>x</p>', { versions: [version('b', 2)] });
    expect(html).toMatch(/Rendered HTML<span class="src-absent">not stored/);
    expect(html).toContain('No other audit has this page’s HTML to compare with');
    expect(alone('<p>x</p>', { rendered: true })).not.toContain('not stored');
    expect(alone('<p>x</p>')).toContain('aria-label="Compare with another crawl"');
  });

  it('has its tabs named and tied to what they show', () => {
    const html = alone('<p>x</p>');
    expect(html).toContain('role="tablist"');
    expect(html.match(/role="tab"/g)).toHaveLength(3);
    expect(html).toMatch(/role="tab" id="([^"]+)-text" aria-selected="true" aria-controls="\1"/);
    expect(html).toMatch(/role="tabpanel"/);
  });
});

describe('links from an audited page', () => {
  it('open a page, a mail or a call, and nothing else', () => {
    for (const href of ['http://a.test/', 'https://a.test/', 'mailto:a@b.test', 'tel:+1']) expect(safeTarget(href)).toBe(href);
    for (const href of ['javascript:alert(1)', 'JAVASCRIPT:alert(1)', ' java\nscript:alert(1)', 'data:text/html,x', 'vbscript:x', 'file:///etc/passwd', 'blob:https://x', '/relative', '']) expect(safeTarget(href)).toBeUndefined();
    const html = alone('<p><a href="javascript:alert(1)">bad</a> <a href="data:text/html,x">worse</a> <a href="tel:+1">call</a></p>');
    expect(html.match(/<a /g)).toHaveLength(1);
    expect(html).toContain('bad');
  });
  it('are said without the host when it is the page’s own', () => {
    expect(shortTarget('https://x.test/plans?a=1', PAGE)).toBe('/plans?a=1');
    expect(shortTarget('https://y.test/plans', PAGE)).toBe('https://y.test/plans');
  });
});

describe('two versions', () => {
  it('have a sign on each changed side and the changed words marked', () => {
    const { html } = compare('<p>Free for 14 days</p>', '<p>Free for 30 days</p>');
    expect(html).toContain('<span class="sr-only">Removed: </span>Free for <del class="src-word">14</del> days');
    expect(html).toContain('<span class="sr-only">Added: </span>Free for <ins class="src-word">30</ins> days');
    expect(html).toContain('<span class="src-sign" aria-hidden="true">−</span>');
    expect(html).toContain('<span class="src-sign" aria-hidden="true">+</span>');
    expect(html).toContain('1 block of text changed. 0 the same.');
  });

  it('leave the other side of an added or removed line hatched, and say so', () => {
    const { html } = compare(`${filler(0, 3)}<p>Goodbye now</p>`, `<p>Something fresh entirely</p>${filler(0, 3)}`);
    expect(html).toMatch(/is-none" data-side="before"><span class="sr-only">Not there before/);
    expect(html).toMatch(/is-none" data-side="after"><span class="sr-only">Not there any more/);
    expect(html).toContain('<ins class="src-word">Something fresh entirely</ins>');
  });

  it('show a link that leads elsewhere, and a heading of another level, with what changed', () => {
    const { html } = compare('<h2>Same</h2><p>Read <a href="/old">the guide</a></p>', '<h3>Same</h3><p>Read <a href="/new">the guide</a></p>');
    expect(html).toContain('H2 → H3');
    expect(html).toContain('Link target changed');
    expect(html).toContain('<del class="src-word">/old</del>');
    expect(html).toContain('<ins class="src-word">/new</ins>');
  });

  it('stand one above the other where there is no room, and an unchanged line stands once', () => {
    const pages = ['<p>Same</p><p>Free for 14 days</p>', '<p>Same</p><p>Free for 30 days</p>'] as const;
    const wide = compare(...pages).html;
    const narrow = compare(...pages, { view: 'html', expanded: false }).html;
    expect(wide.match(/>Same</g)).toHaveLength(2);
    expect(wide).toContain('src-row is-beside');
    expect(narrow).toContain('src-row is-under');
    expect(narrow.match(/>Same</g)).toHaveLength(1);
    expect(narrow).toContain('>14</del>');
    expect(narrow).toContain('>30</ins>');
  });

  it('add up the kinds of build noise, also when one line has two', () => {
    const page = (n: string) => `<script nonce="${n}">window.__t=17981037${n}</script>`;
    expect(compare(page('11'), page('22'), { view: 'html' }).html).toMatch(/2 differences in 1 line hidden as build noise: (nonces 1, timestamps 1|timestamps 1, nonces 1)\./);
  });

  it('count what is build noise, and can show it', () => {
    const page = (hash: string) => `<script src="/main-${hash}.js"></script><p>Text</p>`;
    const noisy = compare(page('aB3dE5fG'), page('zY8xW6vU'), { view: 'html' }).html;
    expect(noisy).toContain('No changes. Only values that change with every build or request differ.');
    expect(noisy).toContain('1 difference in 1 line hidden as build noise: hashed file names 1.');
    expect(noisy).toContain('Show everything');
    // Not an empty pane: the page itself
    expect(noisy).toContain('title="Differs by build noise only"');
    expect(compare(page('aB3dE5fG'), page('zY8xW6vU'), { view: 'html', diff: { raw: true } }).html).toContain('Hide build noise');
    expect(compare(page('a'), page('a')).html).toContain('No changes. The two files are the same, byte for byte.');
  });

  it('say when a part was too different to compare line by line', () => {
    const { html, diff } = compare(filler(0, 4), filler(0, 4).replace('Line 2', 'Other'));
    const blocky = { ...diff, granularity: 'block' as const, notice: 'Part of the page changed too much.' };
    expect(html).not.toContain('changed too much');
    expect(draw({ kind: 'diff', answer: { url: PAGE, document: 'source', before: side('a', 1), after: side('b', 2), diff: blocky, unavailable: null } }, diff.hunks[0]!.rows)).toContain('Part of the page changed too much.');
  });
});

describe('folding', () => {
  const change = (ordinal: number, from: number, rows = 1, counts: Partial<DiffChange> = {}): DiffChange => ({
    id: `row-${from}`, ordinal, type: 'changed', from, rows, added: 0, removed: 0, changed: rows, before: { line: from, count: rows }, after: { line: from, count: rows }, ...counts,
  });

  it('keeps three rows around a change and puts the rest behind a button that counts them', () => {
    const items = listItems(shownRows(100, [change(1, 20), change(2, 60)]));
    expect(items.filter((item) => item.fold)).toEqual([
      { fold: true, place: 0, count: 17 },
      { fold: true, place: 24, count: 33 },
      { fold: true, place: 64, count: 36 },
    ]);
    const { html } = compare(filler(0, 100), filler(0, 100).replace('Line 50<', 'Other 50<'));
    expect(html).toContain('Show 47 unchanged blocks of text');
    expect(html).toContain('Show 46 unchanged blocks of text');
    expect(html).toContain('Show the whole page');
    expect(html).not.toContain('Line 10<');
  });

  it('opens what was asked for, and never hides a single row', () => {
    expect(listItems(shownRows(100, [change(1, 20)], [[24, 100]])).filter((item) => item.fold)).toEqual([{ fold: true, place: 0, count: 17 }]);
    expect(listItems(shownRows(9, [change(1, 4)])).every((item) => !item.fold)).toBe(true);
  });

  it('finds the item that holds a row, folded or not', () => {
    const items = listItems(shownRows(100, [change(1, 20)]));
    expect(items[itemAt(items, 5)]).toMatchObject({ fold: true, place: 0 });
    expect(items[itemAt(items, 20)]).toEqual({ fold: false, place: 20 });
    expect(items[itemAt(items, 99)]).toMatchObject({ fold: true, place: 24 });
  });

  it('goes through the changes in the order the comparison gives them, round and round', () => {
    const { diff, html } = compare(filler(0, 100), filler(0, 100).replace('Line 10<', 'New 10<').replace('Line 50<', '').replace('Line 90<', 'New 90<'));
    const total = diff.changes.length;
    const walked = [1];
    while (walked.length < total) walked.push(stepChange(total, walked.at(-1)!, 1));
    expect(total).toBe(3);
    expect(walked).toEqual(diff.changes.map((one) => one.ordinal));
    expect(stepChange(total, total, 1)).toBe(1);
    expect(stepChange(total, 1, -1)).toBe(total);
    expect(stepChange(0, 0, 1)).toBe(0);
    // Each stop is on the screen with its id, and the first is where the reader is
    for (const { id } of diff.changes) expect(html).toContain(`id="${id}"`);
    expect(html).toMatch(/1 of 3/);
    expect(html).toMatch(/id="row-10"[^>]*class="src-row is-beside is-now"/);
    expect([...changeOfRow(100, diff.changes)].filter(Boolean)).toEqual([1, 2, 3]);
  });

  it('knows the change a scrolled reader is at', () => {
    const changes = [change(1, 10), change(2, 50), change(3, 90)];
    expect(changeInView(changes, 0, 5)).toBe(1);
    expect(changeInView(changes, 40, 70)).toBe(2);
    expect(changeInView(changes, 60, 70)).toBe(2);
    expect(changeInView(changes, 95, 100)).toBe(3);
    expect(changeInView([], 0, 5)).toBe(0);
  });

  it('marks changes on the strip where they are, each side in its half', () => {
    const marks = stripMarks([change(1, 0, 1, { changed: 0, added: 1 }), change(2, 50, 10), change(3, 90, 1, { changed: 0, removed: 1 })], (place) => place / 100);
    expect(marks).toEqual([
      { top: 0, height: expect.closeTo(0.01), before: false, after: true },
      { top: 0.5, height: expect.closeTo(0.1), before: true, after: true },
      { top: 0.9, height: expect.closeTo(0.01), before: true, after: false },
    ]);
    const many = stripMarks(Array.from({ length: 20_000 }, (_, i) => change(i + 1, i * 2)), (place) => place / 40_000);
    expect(many.length).toBeLessThanOrEqual(300);
    expect(matchMarks([{ place: 50, side: 'after', from: 0, to: 1 }, { place: 50, side: 'after', from: 3, to: 4 }], (place) => place / 100)).toEqual([0.505]);
    const { html } = compare(filler(0, 100), filler(0, 100).replace('Line 50<', 'Other 50<'));
    expect(html.match(/class="src-strip-mark"/g)).toHaveLength(1);
    expect(html).toContain('role="slider"');
  });

  it('puts a mark level with its row: by height as drawn, with a fold as tall as its button', () => {
    // Rows 17 to 23 around the change, 20px each and the changed one wrapped to 60px, between two folds of 35px
    const one = change(1, 20);
    const items = listItems(shownRows(100, [one]));
    const tops = [0];
    for (const item of items) tops.push(tops.at(-1)! + (item.fold ? 35 : item.place === 20 ? 60 : 20));
    const y = (place: number) => heightAt(items, tops, place);
    expect([y(0), y(17), y(20), y(21), y(100)]).toEqual([0, 35, 95, 155, 250]);
    expect(y(8.5)).toBe(17.5);
    expect(stripMarks([one], (place) => y(place) / 250)).toEqual([{ top: 95 / 250, height: 60 / 250, before: true, after: true }]);
    // Only the rows with a match are listed: a change that is not among them has no mark
    const only = [{ fold: false, place: 5 }, { fold: false, place: 40 }] as const;
    expect(stripMarks([change(1, 2), one, change(3, 40), change(4, 60)], (place) => heightAt(only, [0, 20, 40], place) / 40)).toEqual([{ top: 0.5, height: 0.5, before: true, after: true }]);
  });

  it('starts the strip under the dates, and does not stretch a page shorter than the screen over it', () => {
    // First drawn 800px tall, 37 of them the dates; the text's rows are guessed 26px
    const { html } = compare(filler(0, 5), filler(0, 5).replace('Line 2<', 'Other 2<'));
    expect(html).toMatch(/class="src-strip" style="margin-top:36px;border-top-width:1px"/);
    const [, top, height] = /class="src-strip-mark" style="top:min\(([\d.]+)%, 100% - 4px\);height:([\d.]+)%"/.exec(html)!;
    expect(Number(top)).toBeCloseTo((52 / 763) * 100, 1);
    expect(Number(height)).toBeCloseTo((26 / 763) * 100, 1);
    expect(alone('<p>One</p>')).toMatch(/class="src-strip"(?! style)/);
  });
});

describe('search', () => {
  const [before, after] = [filler(0, 100), filler(0, 100).replace('Line 50<', 'Changed line 50<')];

  it('counts matches in folded rows too, an unchanged row once and a changed one on both sides', () => {
    const { diff, html } = compare(before, after, { settings: { query: 'LINE 5' } });
    // 5, 50 to 59, and the old 50
    expect(findMatches(diff.hunks[0]!.rows, 'LINE 5')).toHaveLength(12);
    expect(html).toContain('12 matches in 11 blocks of text.');
    expect(html).toContain('Show only these');
    expect(html).toContain('1 of 12');
    expect(html).toContain('<mark class="src-hit">');
  });

  it('says when there is none, and looks for nothing when nothing is typed', () => {
    expect(compare(before, after, { settings: { query: 'zebra' } }).html).toContain('No match');
    expect(findMatches([{ type: 'same', after: { line: 1, text: 'a  b' } }], '   ')).toEqual([]);
  });

  it('gives a match its row, its side and its characters, in the order of the page', () => {
    const rows: DiffRow[] = [
      { type: 'changed', before: { line: 1, text: 'one two one' }, after: { line: 1, text: 'one' } },
      { type: 'same', before: { line: 2, text: 'main-one.js' }, after: { line: 2, text: 'main-two.js' }, noise: true },
    ];
    expect(findMatches(rows, 'one')).toEqual([
      { place: 0, side: 'before', from: 0, to: 3 },
      { place: 0, side: 'before', from: 8, to: 11 },
      { place: 0, side: 'after', from: 0, to: 3 },
      { place: 1, side: 'before', from: 5, to: 8 },
    ]);
  });

  it('keeps its places in a text with letters that grow in lower case', () => {
    const [match] = findMatches([{ type: 'same', after: { line: 1, text: 'İİ ŞEHİR Ankara' } }], 'ankara');
    expect('İİ ŞEHİR Ankara'.slice(match!.from, match!.to)).toBe('Ankara');
  });

  it('is told of the desktop app’s Find only while the viewer takes it', () => {
    const asked: string[] = [];
    expect(takeFind('find')).toBe(false);
    const stop = onFind((command) => asked.push(command) > 0);
    expect(takeFind('find-next')).toBe(true);
    stop();
    expect(takeFind('find')).toBe(false);
    expect(asked).toEqual(['find-next']);
  });
});

describe('one line', () => {
  it('is cut where an edit, a link, a match or markup starts, and joined is the line again', () => {
    const cell = { line: 1, text: '<a href="/old">Go</a>', parts: [{ text: '<a href="/', changed: false }, { text: 'old', changed: true }, { text: '">Go</a>', changed: false }] };
    const pieces = piecesOf(cell, { html: true, hits: [[10, 12]], current: 10 });
    expect(pieces.map((piece) => piece.text).join('')).toBe(cell.text);
    expect(pieces).toContainEqual({ text: 'ol', kind: 'value', changed: true, match: 'current' });
    expect(pieces).toContainEqual({ text: 'd', kind: 'value', changed: true });
  });

  it('that is very long is drawn around its change, the rest on request', () => {
    const cell = { line: 1, text: `${'a'.repeat(9000)}new${'b'.repeat(9000)}`, parts: [{ text: 'a'.repeat(9000), changed: false }, { text: 'new', changed: true }, { text: 'b'.repeat(9000), changed: false }] };
    const [from, to] = drawnPart(cell)!;
    expect(to - from).toBe(DRAWN);
    expect(cell.text.slice(from, to)).toContain('new');
    expect(drawnPart({ line: 1, text: 'short' })).toBeUndefined();
    expect(alone(`<p>${'word '.repeat(2000)}</p>`)).toContain('Show 7,999 more characters');
  });

  it('of a script is not taken for markup', () => {
    expect(markup('if (a<b) { c("<p>") }')).toEqual([]);
    const text = '<script>if (a<b && "<i>")</script>';
    expect(markup(text).map(({ from, to }) => text.slice(from, to))).toEqual(['<script', '>', '</script', '>']);
    expect(markup("<a b = 'x>y' c>").map(({ kind }) => kind)).toEqual(['tag', 'attribute', 'value', 'attribute', 'tag']);
    // Broken markup ends
    for (const broken of ['<', '<a', '<a b=', '<a b="', '<!--', '<a =x>', '<a "b">', '</', '<a / / b']) expect(() => markup(broken)).not.toThrow();
  });
});

describe('nothing to compare', () => {
  const reason = (change: Partial<Parameters<typeof whyMissing>[0]>) =>
    whyMissing({ side: { startedAt: '2026-12-01T12:00:00Z', html: 'stored' }, removedReason: null, known: true, which: 'before', document: 'source', ...change });

  it('is said in a sentence of its own for each cause, with what to do', () => {
    expect(reason({ known: false }).text).toContain('This page is not in the audit of Dec 1, 2026');
    expect(reason({ known: false }).text).toContain('it is new');
    expect(reason({ known: false, which: 'after' }).text).toContain('it is gone');
    expect(reason({ side: { startedAt: '2026-12-01T12:00:00Z', html: 'removed' }, removedReason: 'newer-crawls' }).text).toContain('newer audits of the site took its place');
    expect(reason({ side: { startedAt: '2026-12-01T12:00:00Z', html: 'removed' }, removedReason: 'size-limit' }).text).toContain('size limit');
    expect(reason({ side: { startedAt: '2026-12-01T12:00:00Z', html: 'not-stored' } }).text).toContain('No HTML was stored');
    expect(reason({ document: 'rendered' }).todo).toContain('open pages in a browser');
    for (const change of [{}, { known: false }, { document: 'rendered' as const }]) expect(reason(change).todo).not.toBe('');
  });

  it('shows the version there is under the sentence, and still offers other audits', () => {
    const page = { ...pageLines('<p>Hello</p>', { rich: true }), auditId: 'b', url: PAGE, kind: 'source' as const, hash: '', rawBytes: 12, storedBytes: 9 };
    const html = draw({ kind: 'page', page, startedAt: side('b', 2).startedAt, reason: { text: 'No HTML was stored.', todo: 'Choose another.' } }, [{ type: 'same', after: page.lines[0]! }]);
    expect(html).toContain('No HTML was stored.');
    expect(html).toContain('Hello');
    expect(html).toMatch(/The version of Dec/);
    expect(html).toContain('Stop comparing');
  });

  it('leaves out config keys and audit ids, which are for the terminal', () => {
    expect(plainMessage('HTML no longer stored for this crawl: newer crawls of the site took its place ([storage] html_crawls_per_site) (2026-12-26-28a802).')).toBe(
      'HTML no longer stored for this crawl: newer crawls of the site took its place.'
    );
  });

  it('is not an error, and an error is not that', () => {
    const none: SourceContent = { kind: 'none', reason: { text: 'Nothing here.', todo: 'Go on.' } };
    expect(draw(none, [])).not.toContain('role="alert"');
    const failed = draw(none, [], { source: { error: 'database is locked' } });
    expect(failed).toContain('role="alert"');
    expect(failed).toContain('database is locked');
    expect(failed).toContain('Retry');
    // Another page's answer is never drawn under this page's address
    const other = alone('<p>Hello</p>', { source: { data: null, loading: true } });
    expect(other).toContain('Reading the stored page…');
  });
});

describe('dates and addresses', () => {
  it('a date has its time only when another audit is of that day', () => {
    const now = new Date('2026-12-26T12:00:00');
    expect(shortDate('2026-12-18T10:00:00', ['2026-12-18T10:00:00', '2026-12-23T10:00:00'], now)).toBe('Dec 18');
    expect(shortDate('2026-12-18T10:05:00', ['2026-12-18T10:05:00', '2026-12-18T12:00:00'], now)).toMatch(/Dec 18.*10:05/);
    expect(shortDate('2025-12-18T10:00:00', [], now)).toContain('2025');
  });

  it('read back what they wrote, also from before there was one viewer', () => {
    for (const usual of ['text', 'html'] as const) {
      for (const view of ['text', 'html', 'rendered'] as const) {
        for (const renderedAs of view === 'rendered' ? (['text', 'html'] as const) : (['html'] as const)) {
          const state = { view, settings: { raw: true, query: 'a b', renderedAs } };
          const params = new URLSearchParams();
          for (const [key, value] of Object.entries(writeSourceAddress(state, usual))) if (value) params.set(key, value as string);
          expect(readSourceAddress(params, usual)).toEqual(state);
        }
      }
    }
    expect(readSourceAddress(new URLSearchParams('view=text&document=rendered'), 'html')).toMatchObject({ view: 'rendered', settings: { renderedAs: 'text' } });
  });
});
