// @vitest-environment jsdom
/** The bar over a list, as a reader uses it: a number is the number of rows it opens, and Back undoes it */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PageRecord } from '../src/site/page-record.js';
import { saveAuditToDatabase } from '../src/storage/save-audit.js';
import { makeAuditResult, tempDatabase } from '../src/storage/audits-db/test-fixtures.js';
import { forgetEntries } from './lib/entry-store.js';
import { $, back, choose, click, close, control, csvColumn, exported, failing, open, page, text, until, useApp } from './test-app.js';

vi.mock('electron', async () => (await import('./test-desktop.js')).electron);

const SITE = 'https://shop.test/';
const RULE = 'core-title-length';
const { db, cleanup } = tempDatabase();
afterAll(cleanup);
useApp(() => db);

const record = (position: number, url: string, facts: Partial<PageRecord> = {}): PageRecord => ({
  position, url, finalUrl: null, state: 'audited', statusCode: 200, firstStatus: 200, redirects: 0, redirectTarget: null, error: null, contentType: 'text/html', depth: position ? 1 : 0,
  indexability: 'indexable', indexabilityReason: null, nofollow: false, title: `Title ${position}`, description: null, h1: null, canonical: null, lang: 'en', pageKind: null, wordCount: 100 + position,
  responseMs: 1, sizeBytes: 1, images: 0, inlinks: 2, outlinks: 0, externalLinks: 0, inSitemap: null, contentHash: null, mainHash: null, render: 'off', lcpMs: null, cls: null, inpMs: null,
  fcpMs: null, ttfbMs: null, tbtMs: null, domNodes: 1, metrics: {}, ...facts,
});
const HOST = 'https://help.shop.test/';
/** One of everything the three bars tell apart, some of it at every depth */
const PAGES: PageRecord[] = [
  record(0, SITE),
  ...Array.from({ length: 12 }, (_, i) => record(i + 1, `${SITE}page-${i}`, { depth: 1 + (i % 6) })),
  record(13, `${SITE}old`, { statusCode: 301, firstStatus: 301, redirects: 0, indexability: 'redirect', depth: 2, title: null }),
  record(14, `${SITE}gone`, { statusCode: 404, firstStatus: 404, indexability: 'error', indexabilityReason: 'HTTP 404', depth: 3, title: null }),
  record(15, `${SITE}broken`, { statusCode: 500, firstStatus: 500, indexability: 'error', indexabilityReason: 'HTTP 500', depth: 12, title: null }),
  record(16, `${SITE}silent`, { statusCode: null as never, firstStatus: null as never, state: 'failed' as never, indexability: 'error', depth: null as never, title: null }),
  record(17, `${HOST}private`, { indexability: 'noindex', nofollow: true, depth: 11 }),
  record(18, `${HOST}blocked`, { indexability: 'blocked', depth: 2 }),
];
let id: string;
let single: string;
beforeAll(() => {
  const outcomes = PAGES.slice(0, 13).map(({ url }, i) => ({ pageUrl: url, status: i % 2 ? ('fail' as const) : ('pass' as const) }));
  id = saveAuditToDatabase(makeAuditResult(SITE, { core: { [RULE]: outcomes } }), { db, pages: PAGES }).auditId;
  single = saveAuditToDatabase(makeAuditResult('https://one.test/', { core: { [RULE]: [{ pageUrl: 'https://one.test/', status: 'fail' as const }] } }), { db, pages: [record(0, 'https://one.test/')] }).auditId;
});
beforeEach(() => {
  localStorage.clear();
  forgetEntries();
  page.height = 5000;
  page.narrow = false;
});
afterEach(() => {
  failing.path = null;
  close();
});

const here = () => new URLSearchParams(window.location.search);
const key = () => [...document.querySelectorAll<HTMLElement>('.list-bar .chart-key > li')];
const parts = () => until(() => (key().length > 0 ? key() : null));
const rows = () => document.querySelectorAll('.tbl-pages tbody tr').length;
const numberOf = (part: HTMLElement) => Number(part.querySelector('.font-medium')!.textContent!.replaceAll(',', ''));
const list = (more = '') => `/audits/${id}/pages${more}`;
const headings = () => [...document.querySelectorAll<HTMLElement>('.tbl-pages thead th')].map((one) => one.textContent);

describe('the bar over the pages', () => {
  it.each(['', '?bar=search', '?bar=depth'])('opens as many rows as each of its parts says: %s', async (more) => {
    await open(list(more));
    const found = [...(await parts())].map((part) => [part.dataset.part!, numberOf(part)] as const);
    // The parts are the whole audit
    expect(found.reduce((sum, [, value]) => sum + value, 0)).toBe(PAGES.length);
    expect(found.length).toBeGreaterThan(3);
    for (const [name, value] of found) {
      await open(list(more));
      await parts();
      await click($(`.list-bar [data-part="${name}"] a`)!);
      await until(() => here().has('f') && text('#screen')!.includes(`${value} ${value === 1 ? 'page' : 'pages'} of ${PAGES.length}`));
      expect([name, rows()]).toEqual([name, value]);
      // The bar is of the whole audit still, and drawn by the same
      expect([key().length, here().get('bar') ?? '']).toEqual([found.length, more.split('=')[1] ?? '']);
    }
  });

  it('takes the place of the filters there are, keeps how the list is drawn, and Back undoes it', async () => {
    const before = '?view=non-indexable&q=o&f=status%3D5xx&cols=url%2Cstatus&sort=url&wrap=1';
    await open(list(before));
    await until(() => rows() === 1);
    await parts();
    await click($('.list-bar [data-part="2xx"] a')!);
    await until(() => rows() === 15);
    expect([...here()]).toEqual([['cols', 'url,status'], ['sort', 'url'], ['wrap', '1'], ['f', 'status=2xx']]);
    await back();
    await until(() => rows() === 1);
    expect(window.location.search).toBe(before);
  });

  it('is not there for one page, and its numbers are not made up when they cannot be read', async () => {
    await open(`/audits/${single}/pages`);
    await until(() => rows() === 1);
    expect($('.list-bar')).toBeNull();
    failing.path = /\/reports/;
    await open(list());
    await until(() => text('.list-bar')?.includes('could not be read'));
    expect([rows(), key().length]).toEqual([PAGES.length, 0]);
    failing.path = null;
    await click(control('Try again')!);
    expect((await parts()).length).toBeGreaterThan(3);
  });
});

describe('the columns of the page list', () => {
  it('have the title under the address, and in its own column where one is chosen', async () => {
    await open(list());
    await until(() => rows() > 0);
    expect(headings()[0]).toBe('URLTitle');
    expect(headings()).not.toContain('Title');
    const first = () => $('.tbl-pages tbody td')!.textContent!;
    expect(first()).toContain('Title 0');
    expect($(`[data-page="${SITE}gone"]`)!.closest('td')!.textContent).toContain('No title');
    // It can still be ordered by, and a third press gives the order back
    await click(control('Title', $('.tbl-pages thead')!)!);
    expect(here().get('sort')).toBe('title');
    await until(() => headings()[0] === 'URLTitle↑');
    await open(list('?cols=url,title,status'));
    await until(() => rows() > 0);
    expect(headings()).toEqual(['URL', 'Title', 'Status']);
    expect(first()).not.toContain('Title 0');
    await open(list('?cols=url,status'));
    await until(() => rows() > 0);
    expect([headings(), first().includes('Title 0')]).toEqual([['URLTitle', 'Status'], true]);
  });

  it('are the columns of the CSV, with the title', async () => {
    await open(list('?cols=url,status'));
    await until(() => rows() > 0);
    const file = await exported('Export CSV of these pages');
    expect([csvColumn(file, 'Title').slice(0, 2), csvColumn(file, 'URL')]).toEqual([['Title 0', 'Title 1'], PAGES.map(({ url }) => url)]);
  });
});

it('one host is a filter, picked from those of the crawl', async () => {
  await open(list('?f=host%3Dshop.test'));
  await until(() => rows() === 17);
  await click(control('Add filter')!);
  const form = await until(() => $('[role=dialog] form'));
  await choose(form.querySelector('select')!, 'host');
  const value = form.querySelector<HTMLSelectElement>('[aria-label=Value]')!;
  expect([...value.options].map((one) => one.textContent)).toEqual(['shop.test (17)', 'help.shop.test (2)']);
  await choose(value, 'help.shop.test');
  await click(form.querySelector<HTMLElement>('[type=submit]')!);
  await until(() => rows() === 2);
  // A page has one host: the one before it is let go of
  expect(here().getAll('f')).toEqual(['host=help.shop.test']);
});
