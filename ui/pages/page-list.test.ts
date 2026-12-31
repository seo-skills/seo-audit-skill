/** The page list and one page's details, drawn from what the storage really answers */
import { afterAll, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as zlib from 'node:zlib';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { AuditsDatabase } from '../../src/storage/audits-db/index.js';
import { makeAuditResult, tempDatabase } from '../../src/storage/audits-db/test-fixtures.js';
import { pageField } from '../../src/storage/audits-db/page-explorer-model.js';
import { saveAuditToDatabase } from '../../src/storage/save-audit.js';
import type { PageRecord } from '../../src/site/page-record.js';
import { getPageDetail, getPagesOverview, listAuditPages } from '../../src/dashboard/pages.js';
import { ColumnList } from '../components/pages/ColumnChooser.js';
import { FilterForm } from '../components/pages/FilterBuilder.js';
import { PageTable } from '../components/pages/PageTable.js';
import { filterWords, listedColumns, nextSort, pageListState, pageValue } from '../lib/page-list.js';
import { pagesHref } from '../lib/page-links.js';
import { limitWords } from '../components/page-panel/Measurements.js';
import { drawFacts, drawSection } from '../components/page-panel/test-panel.js';
import type { SectionId } from '../lib/panel-address.js';
import { usePanel } from '../components/page-panel/usePanel.js';

const draw = (element: ReactElement, at = '/') => renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: [at] }, element));
const words = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const state = (address: string) => pageListState(new URLSearchParams(address));

const SITE = 'https://shop.test/';
const record = (position: number, url: string, facts: Partial<PageRecord> = {}): PageRecord => ({
  position, url: SITE + url, finalUrl: null, state: 'audited', statusCode: 200, firstStatus: 200, redirects: 0, redirectTarget: null, error: null,
  contentType: 'text/html', depth: 1, indexability: 'indexable', indexabilityReason: null, nofollow: false, title: `Title ${url}`, description: null,
  h1: null, canonical: null, lang: 'en', pageKind: 'article', wordCount: 400, responseMs: 100, sizeBytes: 1000, images: 1, inlinks: 2, outlinks: 3,
  externalLinks: 0, inSitemap: true, contentHash: url, mainHash: url, render: 'off', lcpMs: null, cls: null, inpMs: null, fcpMs: null, ttfbMs: null,
  tbtMs: null, domNodes: 900, metrics: {}, ...facts,
});
const { db, cleanup } = tempDatabase();
afterAll(cleanup);
const { auditId } = saveAuditToDatabase(
  makeAuditResult(SITE, { core: { 'core-title-present': [{ pageUrl: `${SITE}gone`, status: 'fail' as const }, { pageUrl: `${SITE}slow`, status: 'pass' as const }] }, perf: { 'perf-response-time': [{ pageUrl: `${SITE}slow`, status: 'fail' as const }] } }),
  {
    db,
    pages: [
      record(0, 'gone', { statusCode: 404, firstStatus: 404, title: null, indexability: 'error', indexabilityReason: 'HTTP 404' }),
      record(1, 'old', { firstStatus: 301, redirects: 1, redirectTarget: `${SITE}new`, finalUrl: `${SITE}new` }),
      record(2, 'slow', { responseMs: 2400 }),
    ],
  }
);
const detail = (url: string, section: SectionId = 'overview') => words(drawSection(db, auditId, SITE + url, section));

describe("the page list's address", () => {
  it('is the query the server runs', () => {
    const { query, view, ownColumns, sort } = state('view=non-indexable&f=word_count%3C300&f=issue%3Dcore-h1-present&q=shoes&cols=title,nonsense,url&sort=-word_count&from=200');
    expect(query).toEqual({ view: 'non-indexable', filters: ['word_count<300', 'issue=core-h1-present'], search: 'shoes', columns: ['url', 'title'], sort: '-word_count', limit: 100, offset: 200 });
    expect([view.id, ownColumns, sort]).toEqual(['non-indexable', false, { name: 'word_count', descending: true }]);
  });

  it('starts with the usual columns, and survives a broken address', () => {
    expect(state('')).toMatchObject({ ownColumns: true, problem: null, view: { id: 'all' }, query: { filters: [], offset: 0 } });
    expect(state('from=-5').query.offset).toBe(0);
    expect(state('f=nothing%3C3').problem).toContain('nothing');
    expect(state('view=nope').problem).toContain('nope');
  });

  it('shows the counts that make the score, and writes the advisory ones beside them', () => {
    const { query, ownColumns } = state('');
    const { read, shown } = listedColumns(query.columns, ownColumns);
    expect(shown.filter((name) => /fail|warn/.test(name))).toEqual(['scored_fails', 'scored_warnings']);
    expect(read.filter((name) => /fail|warn/.test(name))).toEqual(['scored_fails', 'advisory_fails', 'scored_warnings', 'advisory_warnings']);
    // One chosen as a column is not written twice
    expect(listedColumns(['url', 'scored_fails', 'advisory_fails'], false).read).toEqual(['url', 'title', 'scored_fails', 'advisory_fails']);
    const row = { url: `${SITE}gone`, scored_fails: 0, advisory_fails: 4, scored_warnings: 18, advisory_warnings: 0 };
    const table = (columns: string[]) => words(draw(createElement(PageTable, { columns, rows: [row], sort: null, onSort: () => {}, panel: { to: (url: string) => ({ to: url }), open: () => {}, address: null } as never })));
    expect(table(['url', 'scored_fails', 'scored_warnings'])).toMatch(/ 0 \+4 advisory .*18 $/);
    expect(table(['url', 'scored_fails', 'advisory_fails'])).not.toContain('+4');
    // The plain word is for the count that makes the score; the sum says that it is one
    expect(table(['url', 'scored_fails', 'fails'])).toMatch(/ Fails .*Fails with advisory /);
    expect(table(['url', 'scored_fails', 'fails'])).not.toContain('Scored');
  });

  it('carries the pages of one check', () => {
    const query = pagesHref('a1', 'issue=core-h1-present').split('?')[1]!;
    expect(state(query).query.filters).toEqual(['issue=core-h1-present']);
  });

  it('orders by a press: numbers from the largest, text from A, then not at all', () => {
    const number = pageField('word_count')!;
    const text = pageField('title')!;
    expect(nextSort(number, null)).toBe('-word_count');
    expect(nextSort(number, { name: 'word_count', descending: true })).toBe('word_count');
    expect(nextSort(number, { name: 'word_count', descending: false })).toBeNull();
    expect(nextSort(text, { name: 'word_count', descending: true })).toBe('title');
    expect(nextSort(text, { name: 'title', descending: false })).toBe('-title');
  });

  it('writes a filter and a value in words', () => {
    expect(filterWords('issue=core-h1-present', new Map([['core-h1-present', 'H1 Present']]))).toContain('H1 Present');
    expect(filterWords('not a filter', new Map())).toBe('not a filter');
    expect(pageValue(1234, pageField('word_count')!)).toBe('1,234');
    expect(pageValue(404, pageField('status')!)).toBe('404');
    expect(pageValue(false, pageField('in_sitemap')!)).toBe('No');
    expect(pageValue('', pageField('title')!)).toBeNull();
    expect(limitWords({ ruleId: 'x', max: 2500, under: true }, 'ms')).toBe('under 2,500 ms');
    expect(limitWords({ ruleId: 'x', min: 300 }, 'count')).toBe('300 or more');
  });
});

describe('the table and its controls', () => {
  it('links each page, says the order, and colours only an error', () => {
    const { rows, columns } = listAuditPages(db, auditId, { columns: ['url', 'status', 'title'], sort: '-status' })!;
    const Table = () => createElement(PageTable, { rows, columns, sort: { name: 'status', descending: true }, onSort: () => {}, panel: usePanel() });
    const html = draw(createElement(Table), `/audits/${auditId}/pages?sort=-status`);
    expect(html).toContain('aria-sort="descending"');
    // Over the same list: its order stays in the address
    expect(html).toContain(`href="/audits/${auditId}/pages?sort=-status&amp;page=${encodeURIComponent(`${SITE}gone`)}"`);
    // Shown as a path, with the whole address in the text
    expect(html).toMatch(/<span class="sr-only">https:\/\/shop\.test<\/span><span>\/gone/);
    // In a crawl of several hosts the host is seen: a path alone does not say the page
    const Hosts = () => createElement(PageTable, { rows, columns, sort: null, onSort: () => {}, panel: usePanel(), withHost: true });
    expect(draw(createElement(Hosts), `/audits/${auditId}/pages`)).toMatch(/<span class="text-\[var\(--color-text-muted\)\]">shop\.test<\/span><span>\/gone/);
    expect(html.match(/<td[^>]*style="color:var\(--color-fail\)"/g)).toHaveLength(1);
    expect(words(html)).toContain('404 none');
  });

  it('names every control', () => {
    const { rules, fields } = getPagesOverview(db, auditId)!;
    const form = draw(createElement(FilterForm, { rules, fields: new Set(fields), onAdd: () => {} }));
    expect(form).toContain('aria-label="Comparison"');
    expect(form).toContain('aria-label="Value"');
    const list = draw(createElement(ColumnList, { columns: ['url', 'title'], fields: new Set(fields), isDefault: false, onChange: () => {} }));
    expect(list.match(/checked=""/g)).toHaveLength(2);
    expect(list).toContain('no values');
  });
});

describe('one page', () => {
  it('says what failed, and that the inlinks themselves are not stored', () => {
    const page = words(drawFacts(db, auditId, `${SITE}gone`));
    expect(page).toContain('Status 404');
    expect(page).toContain('2 pages of the site link here');
    expect(page).toContain('Which ones is not stored.');
    expect(detail('gone', 'issues')).toContain('1 fails');
    expect(detail('gone', 'links-in')).toMatch(/Link list not stored .* counted 2 pages of the site linking here/);
    expect(detail('gone', 'history')).toContain('This is the only completed audit of the site.');
  });

  it('follows a redirect to its end', () => {
    expect(words(drawFacts(db, auditId, `${SITE}old`))).toMatch(/301 to https:\/\/shop\.test\/new \. Ends at that address with 200/);
  });

  it('puts a number beside its limit', () => {
    expect(detail('slow', 'measurements')).toMatch(/Response time 2,400 ms up to 800 ms Fails/);
  });

  it('opens a page of an 8.1.0 audit, and says what that version did not keep', () => {
    const file = path.join(fs.mkdtempSync(path.join(path.dirname(db.getDb().name), 'old-')), 'audits.db');
    fs.writeFileSync(file, zlib.gunzipSync(fs.readFileSync(path.resolve('src/storage/audits-db/fixtures/audits-8.1.0.db.gz'))));
    const old = AuditsDatabase.open(file);
    try {
      const { auditId: id, startUrl } = old.listAudits({})[0]!;
      expect(getPageDetail(old, id, startUrl)!.page).toBeNull();
      const page = (section: SectionId) => words(drawSection(old, id, startUrl, section));
      expect(page('overview')).toContain('Only the results of the checks are stored for this page');
      expect(page('issues')).toContain('Issues on this page');
      expect(page('measurements')).toContain('stored by a version that kept no measurements');
    } finally {
      old.close();
    }
  });
});
