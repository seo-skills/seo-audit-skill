// @vitest-environment jsdom
/** A change between two crawls of very different size keeps its number, has no colour and says why; between two alike it is green or red */
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest';
import { saveAuditToDatabase } from '../src/storage/save-audit.js';
import { makeAuditResult, tempDatabase } from '../src/storage/audits-db/test-fixtures.js';
import type { PageRecord } from '../src/site/page-record.js';
import type { AuditRunOptions } from '../src/types.js';
import { forgetEntries } from './lib/entry-store.js';
import { COVERAGE_DIFFERS } from './lib/score-change.js';
import { $, click, close, control, open, until, useApp } from './test-app.js';

const RULE = 'core-title-present';
const { db, cleanup } = tempDatabase();
afterAll(cleanup);
useApp(() => db);

const record = (position: number, url: string, statusCode: number): PageRecord => ({
  position, url, finalUrl: null, state: 'audited', statusCode, firstStatus: statusCode, redirects: 0, redirectTarget: null, error: null, contentType: 'text/html', depth: position ? 1 : 0,
  indexability: statusCode === 200 ? 'indexable' : 'error', indexabilityReason: null, nofollow: false, title: url, description: null, h1: null, canonical: null, lang: 'en', pageKind: null, wordCount: 100,
  responseMs: 1, sizeBytes: 1, images: 0, inlinks: 2, outlinks: 0, externalLinks: 0, inSitemap: null, contentHash: null, mainHash: null, render: 'off', lcpMs: null, cls: null, inpMs: null,
  fcpMs: null, ttfbMs: null, tbtMs: null, domNodes: 1, metrics: {},
});
const run = { crawl: true, maxPages: 300, concurrency: 3, measureCwv: false, mobile: false, simulateInteraction: false, categories: [], timeout: 30_000 } as AuditRunOptions;

/** A crawl whose last pages, `wrong` of them, have the issue and answer 404 */
function crawl(site: string, day: number, pages: number, wrong: number, score: number): string {
  const urls = Array.from({ length: pages }, (_, i) => `${site}${i ? `p${i}` : ''}`);
  const bad = (i: number) => i >= pages - wrong;
  const outcomes = urls.map((pageUrl, i) => ({ pageUrl, status: bad(i) ? ('fail' as const) : ('pass' as const) }));
  const { auditId } = saveAuditToDatabase(makeAuditResult(site, { core: { [RULE]: outcomes } }, score), { db, run, pages: urls.map((url, i) => record(i, url, bad(i) ? 404 : 200)) });
  db.getDb().prepare('UPDATE audits SET started_at = ? WHERE audit_id = ?').run(`2026-12-0${day}T10:00:00.000Z`, auditId);
  return auditId;
}

let far: string;
let near: string;
beforeAll(() => {
  crawl('https://shop.test/', 1, 20, 8, 70);
  far = crawl('https://shop.test/', 2, 3, 1, 78);
  crawl('https://example.com/', 1, 20, 8, 70);
  near = crawl('https://example.com/', 2, 19, 1, 78);
});
beforeEach(() => {
  localStorage.clear();
  forgetEntries();
});
afterEach(close);

const GREY = 'var(--color-text-muted)';
const GREEN = 'var(--color-pass)';
/** The element with the colour, and any hint on it or around it */
const changeIn = (box: Element, short: string) => {
  const mark = [...box.querySelectorAll<HTMLElement>('[style*="color"]')].find((one) => one.textContent!.replace(/\s/g, '').startsWith(short));
  return mark && { color: mark.style.color, says: mark.textContent!, hint: mark.closest('[title]')?.getAttribute('title') ?? null };
};

const places: ReadonlyArray<[name: string, path: (id: string) => string, box: () => Element | null | undefined, short: string]> = [
  ['the score on the report', (id) => `/audits/${id}`, () => $('[data-moved]'), '▲8'],
  ['the crawl in brief', (id) => `/audits/${id}`, () => $('[aria-labelledby="the-crawl"]'), '▼7'],
  ['the pages of an issue', (id) => `/audits/${id}/issues/${RULE}`, () => $('.issue-figures'), '▼7'],
  ['the bar over the pages', (id) => `/audits/${id}/pages`, () => $('.list-bar'), '▼7'],
  ['the overview at a glance', (id) => `/audits/${id}/overview`, () => $('[data-section=pages] .glance-worst'), '▼7'],
  ['a section of the overview', (id) => `/audits/${id}/overview?section=pages`, () => $('#report-section'), '▼7'],
  ['the score in Compare', (id) => `/compare/${id}`, () => $('.compare-delta'), '▲8'],
];

it.each(places)('%s', async (_, path, box, short) => {
  const read = async (id: string) => {
    await open(path(id));
    return until(() => box() && changeIn(box()!, short));
  };
  const apart = await read(far);
  expect(apart.color).toBe(GREY);
  expect(apart.says).toContain(COVERAGE_DIFFERS);
  expect(apart.hint?.toLowerCase()).toContain(COVERAGE_DIFFERS);
  const alike = await read(near);
  expect(alike.color).toBe(GREEN);
  expect(alike.says).not.toContain(COVERAGE_DIFFERS);
  expect(alike.hint ?? '').not.toContain(COVERAGE_DIFFERS);
});

/** The changes of a screen that are green or red */
const judged = () => [...document.querySelectorAll<HTMLElement>('#main [style*="color"]')].filter((one) => /^[▲▼]/.test(one.textContent!.trim()) && one.style.color !== GREY && one.style.color !== 'var(--color-text-secondary)');

it.each(['pages', 'indexability', 'content'])('no number of the %s section, drawn or as a table', async (section) => {
  const count = async (id: string) => {
    await open(`/audits/${id}/overview?section=${section}`);
    await until(() => $('#report-section[aria-busy=false] [data-chart]'));
    const drawn = judged().length;
    for (const row of document.querySelectorAll<HTMLElement>('#report-section details:not([open]) > summary')) await click(row);
    for (const toggle of document.querySelectorAll<HTMLElement>('.overview-toggle')) await click(toggle);
    return drawn + judged().length;
  };
  expect(await count(far)).toBe(0);
  expect(await count(near)).toBeGreaterThan(0);
});

it('says the same reason beside the points of a category', async () => {
  await open(`/compare/${far}`);
  await click(await until(() => control('Show the scores')));
  const cell = await until(() => $('[aria-label="Categories that moved"] td:last-child'));
  expect(cell.textContent).toContain(COVERAGE_DIFFERS);
});

it('is no reason for the agent to be delighted', async () => {
  const mood = async (id: string) => {
    await open(`/audits/${id}`, { fromRun: true });
    await until(() => $('[data-moved]') && $('#fix-queue .agent'));
    return $('#fix-queue .agent')!.getAttribute('data-state');
  };
  expect(await mood(far)).not.toBe('delighted');
  expect(await mood(near)).toBe('delighted');
});
