// @vitest-environment jsdom
/** The overview in the app: its place among an audit's views, its sections in the address, and what it says while and after a read */
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { tempDatabase } from '../src/storage/audits-db/test-fixtures.js';
import type { SiteReportQuery, SiteReportsDto } from '../electron/shared/ipc-types.js';
import { forgetEntries } from './lib/entry-store.js';
import { httpApi } from './lib/http-api.js';
import { SECTION_IDS } from './lib/site-reports.js';
import { SHOP_REPORTS } from './test-reports.js';
import { $, back, click, close, control, open, settle, text, until, useApp } from './test-app.js';
import { store } from './test-site.js';

const { db, cleanup } = tempDatabase();
afterAll(cleanup);
useApp(() => db);
const S = 'https://shop.test/';
const crawl = store(db, { site: S, day: 3, pages: [[S], [`${S}a`], [`${S}b`]], rules: { core: { 'core-h1-present': [{ pageUrl: S, status: 'pass' }] } } });

const answer = async (auditId: string, { sections, against }: SiteReportQuery = {}): Promise<SiteReportsDto | null> => ({
  ...SHOP_REPORTS,
  auditId,
  previous: against === null ? null : SHOP_REPORTS.previous,
  notCompared: against === null ? 'Not compared with another audit.' : null,
  sections: SHOP_REPORTS.sections.filter(({ id }) => sections?.includes(id)),
});
const read = vi.spyOn(httpApi, 'getSiteReports');
beforeEach(() => {
  localStorage.clear();
  forgetEntries();
  read.mockReset().mockImplementation(answer);
});
afterEach(close);

const at = (more = '') => `/audits/${crawl}/overview${more}`;
/** In the menu; a section's own content may link by the same name */
const sectionLink = (label: string) => { const nav = $('[aria-label="Sections of the overview"]'); return nav && control(label, nav); };
/** The section on the screen, once it has come: its name is the title of the screen */
const heading = () => ($('#report-section[aria-busy=false] :is(.overview-charts, .overview-facts, .overview-notes)') ? text('#screen h1') : null);
const rows = () => [...document.querySelectorAll<HTMLElement>('.glance-row')];
const filled = () => rows().length > 0 && rows().every((row) => row.getAttribute('aria-busy') === 'false');

it('goes through the sections in the address', async () => {
  await open(at('?section=pages'));
  await until(() => heading() && document.title.includes('shop.test'));
  expect(heading()).toBe('Pages');
  await click(await until(() => sectionLink('Indexability')));
  await until(() => heading() === 'Indexability');
  expect(window.location.search).toBe('?section=indexability');
  expect(text('[aria-label="Sections of the overview"] [aria-current]')).toBe('Indexability');
  expect(document.activeElement?.textContent).toBe('Indexability');
  await back();
  await until(() => heading() === 'Pages');
  expect(read.mock.calls.map(([, query]) => query)).toEqual([{ sections: ['pages'] }, { sections: ['indexability'] }, { sections: ['pages'] }]);
});

it('never shows one section under the name of another while it reads', async () => {
  await open(at('?section=pages'));
  await until(heading);
  let come = (_: SiteReportsDto | null) => {};
  read.mockImplementationOnce(() => new Promise((done) => (come = done)));
  await click(await until(() => sectionLink('Content')));
  expect(text('#report-section')).toBe('Reading content…');
  come(await answer(crawl, { sections: ['content'] }));
  await until(() => heading() === 'Content');
});

it('reads longer rankings on request, once', async () => {
  await open(at('?section=links'));
  await until(heading);
  await click($('#more-anchors > summary')!);
  await click(await until(() => [...document.querySelectorAll<HTMLElement>('#report-section button')].find((one) => one.textContent!.startsWith('Show more'))));
  await until(() => read.mock.calls.length === 2);
  await settle();
  expect(read.mock.calls[1]![1]).toEqual({ sections: ['links'], top: 50 });
  expect(text('#report-section')).toContain('8,214 more are not shown.');
  expect(text('#report-section')).not.toContain('Show more');
});

it('keeps the audit it is compared with from section to section', async () => {
  await open(at('?section=pages&against=none'));
  await until(heading);
  expect(text('#report-section')).toContain('Not compared with another audit.');
  await click(await until(() => sectionLink('Redirects')));
  await until(() => heading() === 'Redirects');
  expect(read.mock.lastCall![1]).toEqual({ sections: ['redirects'], against: null });
  await click(control('Compare with the crawl before it')!);
  await until(() => text('#report-section')!.includes('Changes are since'));
  expect(window.location.search).toBe('?section=redirects');
});

it('shows what the answer says to know before reading its numbers', async () => {
  read.mockImplementation(async (auditId, query) => ({ ...(await answer(auditId, query))!, notice: 'The audit compared with ran with other options.' }));
  await open(at('?section=pages'));
  await until(heading);
  expect(text('#report-section')).toContain('The audit compared with ran with other options.');
});

it('says what went wrong, and reads again', async () => {
  read.mockRejectedValueOnce(new Error('database is locked'));
  await open(at());
  await until(() => $('#report-section [role=alert]'));
  expect(text('#report-section')).toBe('The overview could not be read: database is locked Try again');
  await click(control('Try again')!);
  await until(filled);
  read.mockResolvedValueOnce(null);
  await open(at());
  await until(() => text('#report-section') === 'There is no overview of this audit.');
});

it('opens at a glance: a row for every section, filled one after another', async () => {
  const waiting: Array<() => void> = [];
  read.mockImplementation((auditId, query) => new Promise((done) => waiting.push(() => done(answer(auditId, query)))));
  const next = async () => {
    await until(() => waiting.length > 0);
    waiting.shift()!();
  };
  await open(at());
  await next();
  // The first is there while the others are read
  await until(() => rows()[0]?.getAttribute('aria-busy') === 'false');
  expect([rows().length, rows()[0]!.textContent, rows()[1]!.textContent]).toEqual([11, expect.stringContaining('277 broken pages'), 'IndexabilityReading…']);
  for (let left = 10; left > 0; left--) await next();
  await until(filled);
  expect(read.mock.calls.map(([, query]) => query!.sections)).toEqual(SECTION_IDS.map((id) => [id]));
  expect([text('#screen h1'), text('[aria-label="Sections of the overview"] [aria-current]')]).toEqual(['Overview', 'At a glance']);
  expect(rows().map((row) => row.dataset.section)).toEqual(SECTION_IDS);
  // What was not stored is not called right, nor 0
  expect(rows()[9]!.textContent).toBe('Images, scripts and stylesNot in this auditNot in this audit');
  read.mockImplementation(answer);
  await click(control('Links', rows()[2]!)!);
  await until(() => heading() === 'Links');
  expect(window.location.search).toBe('?section=links');
});

it('misses only the row that could not be read', async () => {
  read.mockImplementation(async (auditId, query) => {
    if (query!.sections![0] === 'links') throw new Error('database is locked');
    return answer(auditId, query);
  });
  await open(at());
  await until(filled);
  expect(rows()[2]!.textContent).toBe('LinksNot in this auditCould not be read');
  expect(rows()[3]!.textContent).toContain('38 chains');
});

it('stops reading when the glance is left', async () => {
  let come = () => {};
  read.mockImplementationOnce((auditId, query) => new Promise((done) => (come = () => done(answer(auditId, query)))));
  await open(at());
  await until(() => read.mock.calls.length === 1);
  await click(await until(() => sectionLink('Content')));
  await until(() => heading() === 'Content');
  come();
  await settle();
  expect(read.mock.calls.map(([, query]) => query!.sections)).toEqual([['pages'], ['content']]);
});

it('draws a chart as a table and back, and keeps it for whoever comes Back', async () => {
  await open(at('?section=pages'));
  await until(heading);
  const chart = () => $('[data-chart="status-by-depth"]')!;
  expect(chart().querySelector('table')).toBeNull();
  await click($('[data-chart="status-by-depth"] .overview-toggle')!);
  expect(chart().querySelectorAll('[data-row]').length).toBeGreaterThanOrEqual(6);
  await click(await until(() => sectionLink('Content')));
  await until(() => heading() === 'Content');
  await back();
  await until(() => heading() === 'Pages');
  expect(chart().querySelector('table')).not.toBeNull();
  await click($('[data-chart="status-by-depth"] .overview-toggle')!);
  expect(chart().querySelector('table')).toBeNull();
});
