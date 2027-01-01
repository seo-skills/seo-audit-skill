// @vitest-environment jsdom
/** The menu beside an audit's screens: its numbers against the lists they open, and, in one row, how it opens and closes */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { listAuditFiles } from '../src/dashboard/files.js';
import { listAllLinks } from '../src/dashboard/links.js';
import { tempDatabase } from '../src/storage/audits-db/test-fixtures.js';
import { forgetEntries } from './lib/entry-store.js';
import { httpApi } from './lib/http-api.js';
import { $, click, close, control, inMenu, open, press, settle, text, until, useApp } from './test-app.js';
import { pageLink, store } from './test-site.js';

const { db, cleanup } = tempDatabase();
afterAll(cleanup);
useApp(() => db);

const SITE = 'https://shop.test/';
const rules = { core: { 'core-title-present': [{ pageUrl: SITE, status: 'fail' as const }], 'core-h1-present': [{ pageUrl: SITE, status: 'pass' as const }] } };
let now: string;
let before: string;
let alone: string;
let old: string;
beforeAll(() => {
  before = store(db, { site: SITE, day: 3, rules, pages: [[SITE], [`${SITE}a`]] });
  now = store(db, { site: SITE, day: 9, rules, pages: [[SITE], [`${SITE}a`], [`${SITE}b`]], links: { [SITE]: [pageLink(`${SITE}a`, 'A'), pageLink(`${SITE}b`, 'B')] } });
  alone = store(db, { site: SITE, day: 10, rules, pages: [[SITE]] });
  old = store(db, { site: 'https://old.test/', day: 2, rules, pages: [['https://old.test/']] });
  db.getDb().prepare('UPDATE audits SET links_state = NULL WHERE audit_id = ?').run(old);
});
beforeEach(() => {
  localStorage.clear();
  forgetEntries();
});
afterEach(() => {
  vi.restoreAllMocks();
  return close();
});

const count = (label: string) => inMenu(label)?.querySelector('.figure')?.textContent?.trim();
const bar = () => $<HTMLButtonElement>('.audit-bar')!;

describe('the numbers of the menu', () => {
  it('are the rows of the lists they open', async () => {
    await open(`/audits/${now}`);
    await until(() => count('All pages'));
    expect(count('All pages')).toBe('3');
    expect(count('All links')).toBe(String(listAllLinks(db, now, {})!.total));
    // Beside "Report" a number alone would read as the score
    expect(count('Report')).toBe('1 fix');
    expect(document.querySelectorAll('[id^="fix-core-"][aria-expanded]')).toHaveLength(1);
    // Of a screen that is no list there is none
    expect(count('Overview')).toBeUndefined();
    await click(inMenu('All pages')!);
    await until(() => $('.tbl-pages'));
    expect(document.querySelectorAll('[data-page]')).toHaveLength(3);
  });

  it('are not written when they are not known, and the menu is there without them', async () => {
    await open(`/audits/${old}`);
    await until(() => count('All pages'));
    expect(count('All links')).toBeUndefined();
    const files = listAuditFiles(db, old, { limit: 0 })!;
    expect(count('All files')).toBe(files.stored ? String(files.total) : undefined);
    await close();
    vi.spyOn(httpApi, 'getMenuCounts').mockRejectedValue(new Error('no'));
    await open(`/audits/${now}`);
    await until(() => inMenu('All pages'));
    await settle();
    expect(count('All pages')).toBeUndefined();
    expect($('#screen [role=alert]')).toBeNull();
  });
});

it('stands outside of the content, stays while a screen changes, and is not there for the other screens', async () => {
  await open(`/audits/${now}`);
  const menu = await until(() => $('.audit-rail'));
  expect(menu.closest('#main')).toBeNull();
  expect(menu.compareDocumentPosition($('#main')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  await click(inMenu('All links')!);
  await until(() => text('#screen h1') === 'All links' || $('#all-links'));
  expect($('.audit-rail')).toBe(menu);
  await open('/');
  expect($('.audit-rail')).toBeNull();
});

it('has the audits of the site, and opens the same screen of another', async () => {
  await open(`/audits/${now}/folders`);
  await until(() => inMenu('By folder') && $('.audit-site-time')!.textContent !== 'Audits');
  await click($('.audit-site')!);
  const audits = [...document.querySelectorAll<HTMLElement>('[role^=menuitem]')];
  expect(audits).toHaveLength(4);
  expect(audits.map((one) => one.getAttribute('aria-checked'))).toEqual([null, 'false', 'true', 'false']);
  await click(audits[3]!);
  expect(window.location.pathname).toBe(`/audits/${before}/folders`);
  await until(() => $('.audit-site-time')!.textContent !== 'Audits');
  await click($('.audit-site')!);
  // One page has no folders
  await click([...document.querySelectorAll<HTMLElement>('[role^=menuitem]')][1]!);
  expect(window.location.pathname).toBe(`/audits/${alone}`);
});

describe('in one row', () => {
  it('names the screen, and opens; Escape closes it and gives the focus back', async () => {
    await open(`/audits/${now}/pages`);
    await until(bar);
    expect(bar().textContent).toBe('shop.test All pages');
    expect([bar().getAttribute('aria-expanded'), document.getElementById(bar().getAttribute('aria-controls')!) !== null]).toEqual(['false', true]);
    await click(bar());
    expect([bar().getAttribute('aria-expanded'), $('.audit-rail')!.dataset.open]).toEqual(['true', 'true']);
    inMenu('Report')!.focus();
    await press('Escape');
    expect([bar().getAttribute('aria-expanded'), document.activeElement]).toEqual(['false', bar()]);
  });

  it('closes when a screen or a section is chosen', async () => {
    await open(`/audits/${now}/overview`);
    await until(bar);
    await click(bar());
    await click(control('Links', $('[aria-label="Sections of the overview"]')!)!);
    expect([bar().getAttribute('aria-expanded'), window.location.search]).toEqual(['false', '?section=links']);
    await click(bar());
    await click(inMenu('Overview')!);
    expect(bar().getAttribute('aria-expanded')).toBe('false');
  });

  it('closes the list of audits first', async () => {
    await open(`/audits/${now}`);
    await until(bar);
    await click(bar());
    await click($('.audit-site')!);
    await press('Escape');
    expect([$('[role=menu]'), bar().getAttribute('aria-expanded')]).toEqual([null, 'true']);
  });
});

it('an issue has a screen at its address, in the menu of the report; the old address leads to it', async () => {
  for (const address of [`/audits/${now}/issues/core-title-present?search=a`, `/audits/${now}?issue=core-title-present&search=a`]) {
    await open(address);
    await until(() => $('.issue-figures'));
    expect(window.location.pathname + window.location.search).toBe(`/audits/${now}/issues/core-title-present?search=a`);
    expect(inMenu('Report')!.getAttribute('aria-current')).toBe('page');
    // The queue is on the report
    expect([...document.querySelectorAll('.skip-link')].map((one) => one.textContent)).toEqual(['Skip to content']);
  }
});

it('a report can be skipped to its queue', async () => {
  await open(`/audits/${now}`);
  await until(() => $('#fix-queue'));
  expect([...document.querySelectorAll('.skip-link')].map((one) => one.textContent)).toEqual(['Skip to content', 'Skip to the fix queue']);
  await open(`/audits/${now}/links`);
  expect(document.querySelectorAll('.skip-link')).toHaveLength(1);
});
