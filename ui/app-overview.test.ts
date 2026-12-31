// @vitest-environment jsdom
/** The overview in the app: its place among an audit's views, its sections in the address, and what it says while and after a read */
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { tempDatabase } from '../src/storage/audits-db/test-fixtures.js';
import type { SiteReportQuery, SiteReportsDto } from '../electron/shared/ipc-types.js';
import { forgetEntries } from './lib/entry-store.js';
import { httpApi } from './lib/http-api.js';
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
const heading = () => text('#report-section h2');

it('opens on the pages, and goes through the sections in the address', async () => {
  await open(at());
  await until(() => heading() && document.title.includes('shop.test'));
  expect([text('#screen h1'), heading(), document.title]).toEqual(['Overview', 'Pages', 'Overview · shop.test · SEOmator']);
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
  await open(at());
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
  await click(await until(() => [...document.querySelectorAll<HTMLElement>('#report-section button')].find((one) => one.textContent!.startsWith('Show more'))));
  await until(() => read.mock.calls.length === 2);
  await settle();
  expect(read.mock.calls[1]![1]).toEqual({ sections: ['links'], top: 50 });
  expect(text('#report-section')).toContain('8,214 more are not shown.');
  expect(text('#report-section')).not.toContain('Show more');
});

it('keeps the audit it is compared with from section to section', async () => {
  await open(at('?against=none'));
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
  await open(at());
  await until(heading);
  expect(text('#report-section')).toContain('The audit compared with ran with other options.');
});

it('says what went wrong, and reads again', async () => {
  read.mockRejectedValueOnce(new Error('database is locked'));
  await open(at());
  await until(() => $('#report-section [role=alert]'));
  expect(text('#report-section')).toBe('The overview could not be read: database is locked Try again');
  await click(control('Try again')!);
  await until(() => heading() === 'Pages');
  read.mockResolvedValueOnce(null);
  await open(at());
  await until(() => text('#report-section') === 'There is no overview of this audit.');
});
