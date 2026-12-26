// @vitest-environment jsdom
/** The lists of an audit as a reader uses them: numbers that agree with their lists, and every way in and out of them */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PageLink } from '../src/site/page-links.js';
import type { PageRecord } from '../src/site/page-record.js';
import { listAuditLinks } from '../src/dashboard/links.js';
import { saveAuditToDatabase } from '../src/storage/save-audit.js';
import { makeAuditResult, tempDatabase } from '../src/storage/audits-db/test-fixtures.js';
import { forgetEntries } from './lib/entry-store.js';
import { $, click, close, control, failing, open, page, press, settle, text, until, useApp } from './test-app.js';

const SITE = 'https://shop.test/';
const RULE = 'core-title-length';
const NOTE = 'geo-llms-txt';
const { db, cleanup } = tempDatabase();
afterAll(cleanup);
useApp(() => db);

const record = (position: number, url: string, title: string): PageRecord => ({
  position, url, finalUrl: null, state: 'audited', statusCode: 200, firstStatus: 200, redirects: 0, redirectTarget: null, error: null, contentType: 'text/html', depth: position ? 1 : 0,
  indexability: 'indexable', indexabilityReason: null, nofollow: false, title, description: null, h1: null, canonical: null, lang: 'en', pageKind: null, wordCount: 100 + position,
  responseMs: 1, sizeBytes: 1, images: 0, inlinks: 2, outlinks: 0, externalLinks: 0, inSitemap: null, contentHash: null, mainHash: null, render: 'off', lcpMs: null, cls: null, inpMs: null,
  fcpMs: null, ttfbMs: null, tbtMs: null, domNodes: 1, metrics: {},
});
const link = (url: string, type: PageLink['type'] = 'link'): PageLink => ({ url, internal: true, type, anchor: type === 'link' ? 'Words' : '', nofollow: false, sponsored: false, ugc: false, navigation: false });

// /moved has no link and is redirected; /variant names /target as its canonical; the others link to it
const [TARGET, VARIANT, MOVED] = [`${SITE}target`, `${SITE}variant`, `${SITE}moved`];
const LONG = Array.from({ length: 247 }, (_, i) => `${SITE}catalogue/${i % 2 ? 'summer' : 'winter'}/a-name-that-is-longer-than-its-column-${String(i).padStart(3, '0')}-by-far`);
const URLS = [SITE, TARGET, VARIANT, MOVED, ...LONG];

let id: string;
beforeAll(() => {
  // A third fail it; the advisory check warns on two pages of three
  const outcomes = (status: 'fail' | 'warn', take: (i: number) => boolean) => URLS.map((pageUrl, i) => ({ pageUrl, status: take(i) ? status : ('pass' as const), message: 'What was seen' }));
  const result = makeAuditResult(SITE, { core: { [RULE]: outcomes('fail', (i) => i % 3 === 0) }, geo: { [NOTE]: outcomes('warn', (i) => i % 3 !== 0) } });
  for (const category of result.categoryResults) {
    if (category.categoryId !== 'geo') continue;
    for (const one of category.results) one.advisory = true;
    Object.assign(category, { passCount: 0, warnCount: 0, failCount: 0 });
  }
  ({ auditId: id } = saveAuditToDatabase(result, {
    db,
    pages: URLS.map((url, i) => record(i, url, `Title ${Math.floor(i / 2)}`)),
    links: {
      pages: new Map(URLS.map((url, i) => [i, url === MOVED ? [link(TARGET, 'redirect')] : url === VARIANT ? [link(TARGET), link(TARGET, 'canonical')] : url === TARGET ? [] : [link(TARGET)]])),
      targets: [{ url: TARGET, internal: true, page: 1, check: 'ok', status: 200, redirectsTo: null, reason: null }],
    },
  }));
});
beforeEach(() => {
  localStorage.clear();
  forgetEntries();
  page.height = 5000;
  page.narrow = false;
});
afterEach(close);

const here = () => new URLSearchParams(window.location.search);
const at = (url: string, more = '') => `/audits/${id}/pages?page=${encodeURIComponent(url)}${more}`;
const tab = (label: string) => [...document.querySelectorAll<HTMLElement>('.panel-tab')].find((one) => one.firstElementChild!.textContent === label);
const countOf = (label: string) => tab(label)?.querySelector('.figure')?.textContent ?? null;
const said = () => text('.panel-content')!;
const enter = (field: HTMLInputElement, value: string) => {
  field.value = value;
  return field.form!.requestSubmit();
};

describe('links that are not links', () => {
  it('are in the number of the menu, of the list and of the sentence alike: links in', async () => {
    await open(at(TARGET, '&section=links-in'));
    await until(() => $('.tbl-links'));
    const { counts, total } = listAuditLinks(db, id, TARGET, { direction: 'in' })!;
    expect(total).toBe(counts!.links + 2);
    expect(countOf('Links in')).toBe(String(total));
    expect(said()).toContain(`of ${total}`);
    expect(said()).toContain(`${counts!.links} links from ${counts!.pages} pages. 1 page names it as its canonical. 1 URL redirects here. The list has all ${total}.`);
  });

  it('are in the number of the menu, of the list and of the sentence alike: links out', async () => {
    await open(at(VARIANT, '&section=links-out'));
    await until(() => $('.tbl-links'));
    expect(countOf('Links out')).toBe('2');
    expect(document.querySelectorAll('.tbl-links tbody tr')).toHaveLength(2);
    expect(control('All 2')).toBeTruthy();
    expect(said()).toMatch(/1 link to 1 address: .* It names another address as its canonical\. The list has all 2\./);
  });

  it('are said where a page has no other', async () => {
    await open(at(MOVED, '&section=links-out'));
    await until(() => $('.tbl-links'));
    expect(countOf('Links out')).toBe('1');
    expect(document.querySelectorAll('.tbl-links tbody tr')).toHaveLength(1);
    expect(said()).toContain('This page has no link to another page. Its own URL redirects.');
  });
});

describe('the page panel', () => {
  it('copies the address of what is on the screen, so the link opens the same page and section', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await open(at(TARGET, '&section=links-in'));
    await click(await until(() => control('Copy link')));
    expect(writeText.mock.calls).toEqual([[window.location.href]]);
    const copied = new URL((writeText.mock.calls as unknown as string[][])[0]![0]!);
    expect([copied.pathname, copied.searchParams.get('page'), copied.searchParams.get('section')]).toEqual([`/audits/${id}/pages`, TARGET, 'links-in']);
  });

  it('is over the whole window of a phone, and nothing under it can be reached', async () => {
    page.narrow = true;
    await open(at(TARGET));
    const panel = await until(() => $('.page-panel'));
    expect(panel.getAttribute('aria-modal')).toBe('true');
    expect($('#screen')!.hasAttribute('inert')).toBe(true);
    await press('Escape');
    await until(() => !$('.page-panel'));
    expect($('#screen')!.hasAttribute('inert')).toBe(false);
    page.narrow = false;
    await open(at(TARGET));
    expect((await until(() => $('.page-panel'))).hasAttribute('aria-modal')).toBe(false);
    expect($('#screen')!.hasAttribute('inert')).toBe(false);
  });

  it('has the filters of its links behind a button where there is no room for them', async () => {
    await open(at(TARGET, '&section=links-in&l.rel=followed'));
    const button = await until(() => [...document.querySelectorAll<HTMLElement>('.panel-content button')].find((one) => one.textContent!.startsWith('Filters')));
    // The button is for a phone only; a wide window has the filters without it
    expect(button.className).toContain('md:hidden');
    expect(button.textContent).toBe('Filters1');
    const filters = button.nextElementSibling!;
    expect(filters.querySelectorAll('select').length).toBeGreaterThan(3);
    expect([filters.classList.contains('hidden'), filters.classList.contains('md:flex')]).toEqual([true, true]);
    await click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(filters.classList.contains('hidden')).toBe(false);
    await click(button);
    expect(filters.classList.contains('hidden')).toBe(true);
  });

  it('opens at the issues from the pages of an issue, and at the overview from any other list', async () => {
    for (const [filter, section] of [[`?f=${encodeURIComponent(`issue=${RULE}`)}`, 'Issues'], ['', 'Overview']] as const) {
      await open(`/audits/${id}/pages${filter}`);
      await click(await until(() => $(`[data-page="${SITE}"]`)));
      // The page is known, and with it whether it has the issue
      await until(() => countOf('Issues'));
      expect($('.panel-tab[aria-current]')!.firstElementChild!.textContent).toBe(section);
    }
  });
});

describe('the page list', () => {
  it('marks the row whose page is open', async () => {
    await open(at(TARGET));
    await until(() => $('.tbl-pages tr[aria-current=true]'));
    expect([...document.querySelectorAll('.tbl-pages tr[aria-current=true] [data-page]')].map((one) => one.getAttribute('data-page'))).toEqual([TARGET]);
  });

  it('starts over when it is narrowed', async () => {
    await open(`/audits/${id}/pages?from=100`);
    await click(await until(() => [...document.querySelectorAll<HTMLElement>('#screen [aria-label=Views] button')].find((one) => !one.textContent!.startsWith('All'))));
    expect(here().has('from')).toBe(false);
  });

  it('shows whole addresses on request, and keeps that in the address', async () => {
    await open(`/audits/${id}/pages`);
    const box = await until(() => $<HTMLInputElement>('label[title^="Each address"] input'));
    await until(() => $('.tbl-pages'));
    expect($('.urls-whole')).toBeNull();
    await click(box);
    expect(here().get('wrap')).toBe('1');
    expect($('.urls-whole .tbl-pages')).not.toBeNull();
    expect($('.urls-whole .url-cut')).toBeNull();
    await click($<HTMLInputElement>('label[title^="Each address"] input')!);
    expect(here().has('wrap')).toBe(false);
  });

  it('can be opened at any of its pages by the number', async () => {
    await open(`/audits/${id}/pages`);
    const field = () => $<HTMLInputElement>('#screen input[name=page]');
    expect((await until(field)).getAttribute('aria-label')).toBe('Page, of 3');
    const go = async (value: string) => {
      const { act } = await import('react');
      await act(async () => enter(field()!, value));
      await settle();
    };
    await go('3');
    await until(() => text('#screen')!.includes('201–251 of 251'));
    expect(here().get('from')).toBe('200');
    expect(field()!.value).toBe('3');
    // Past the end is the end, before the start is the start, and no number is nowhere
    await go('99');
    expect(here().get('from')).toBe('200');
    await go('x');
    expect([here().get('from'), field()!.value]).toEqual(['200', '3']);
    await go('0');
    await until(() => text('#screen')!.includes('1–100 of 251'));
    expect(here().has('from')).toBe(false);
  });
});

describe('on a phone', () => {
  it('a menu whose button stands at the edge it opens towards is moved into the window', async () => {
    // jsdom has no sizes: a menu 261px wide that ends where its button does, 127px from the left
    const sizes = { offsetWidth: 261, offsetLeft: -150 };
    const old = Object.fromEntries(Object.keys(sizes).map((name) => [name, Object.getOwnPropertyDescriptor(HTMLElement.prototype, name)!]));
    for (const [name, value] of Object.entries(sizes)) Object.defineProperty(HTMLElement.prototype, name, { get: () => value, configurable: true });
    Object.defineProperty(document.documentElement, 'clientWidth', { value: 390, configurable: true });
    try {
      await open(`/audits/${id}/history`);
      await click(await until(() => control('Export CSV of these checks, audit by audit')));
      expect($('[role=menu]')!.style.translate).toMatch(/^158px( 0(px)?)?$/);
    } finally {
      for (const [name, descriptor] of Object.entries(old)) Object.defineProperty(HTMLElement.prototype, name, descriptor);
      delete (document.documentElement as { clientWidth?: number }).clientWidth;
    }
  });

  it('the shape of a report that is still read is no wider than the window', async () => {
    failing.path = null;
    const real = globalThis.fetch;
    vi.stubGlobal('fetch', () => new Promise(() => {}));
    try {
      await open(`/audits/${id}`);
      const shape = await until(() => $('[aria-label="Loading the audit"]'));
      // What is as wide as it says may shrink, and so may the grid cell around it, which would grow to its content
      for (const bar of shape.querySelectorAll<HTMLElement>('[class*="w-["], .w-80, .w-96')) expect(bar.className).toContain('max-w-full');
      for (const cell of shape.querySelectorAll('.grid > div')) expect(cell.classList.contains('min-w-0')).toBe(true);
    } finally {
      vi.stubGlobal('fetch', real);
    }
  });
});

describe('the other views', () => {
  it('lead from a check by folder to all its pages', async () => {
    await open(`/audits/${id}/folders?check=${RULE}`);
    const all = await until(() => control('All 84 pages'));
    expect(new URL(all.getAttribute('href')!, SITE).searchParams.getAll('f')).toEqual([`issue=${RULE}`]);
    await click(all);
    await until(() => text('#screen')?.includes('84 pages of 251'));
  });

  it('say how much of the fails and warnings of a folder is advisory', async () => {
    await open(`/audits/${id}/folders`);
    const row = await until(() => [...document.querySelectorAll('#folder-table tbody tr')].find((one) => one.textContent!.startsWith('shop.test')));
    expect([...row.querySelectorAll('td.num')].slice(-2).map((one) => one.textContent)).toEqual(['84', '167']);
    expect(text('#screen')).toContain('Advisory checks, which are never scored, are counted too: 0 of the fails and 167 of the warnings are theirs.');
    await open(`/audits/${id}/folders?category=core`);
    await until(() => $('#folder-table'));
    expect(text('#screen')).not.toContain('Advisory checks');
  });

  it('keep the open group of duplicates in the address, and start over when they are filtered', async () => {
    await open(`/audits/${id}/duplicates?from=50`);
    const group = await until(() => $('#groups [aria-expanded=false]'));
    await click(group);
    const opened = here().get('open');
    expect(opened).toBeTruthy();
    await until(() => $('#groups [aria-expanded=true]'));
    expect(here().get('from')).toBe('50');
    // The link opens the same group
    await open(`/audits/${id}/duplicates?from=50&open=${encodeURIComponent(opened!)}`);
    await until(() => $('#groups [aria-expanded=true]'));
    await click(await until(() => [...document.querySelectorAll<HTMLElement>('[aria-label="What is the same"] button')].find((one) => one.textContent!.startsWith('Same title'))));
    expect([here().get('kind'), here().has('from'), here().has('open')]).toEqual(['title', false, false]);
  });

  it('save the history of issues as it is narrowed', async () => {
    await open(`/audits/${id}/history`);
    await click(await until(() => control('Export CSV of these checks, audit by audit')));
    expect(document.querySelectorAll('[role=menuitem]')).toHaveLength(3);
    await open(`/audits/${id}/history?check=${RULE}`);
    await until(() => control('Export CSV of this check, audit by audit'));
  });
});

it('the report counts its checks once, and beside that on every page: on the tabs and on each closed category', async () => {
  await open(`/audits/${id}`);
  const tabs = await until(() => $('[aria-label="Filter checks"]'));
  const read = () => [...tabs.children].map((one) => one.textContent!.replace(/\s+/g, ' ').trim());
  expect(read()).toEqual(['All 2page by page 502', 'Fails 1page by page 84', 'Warnings 0page by page 0', 'Passes 0page by page 167', 'Advisory 1page by page 251']);
  const core = $('#category-core > button')!;
  expect(core.getAttribute('aria-expanded')).toBe('false');
  expect(core.textContent).toContain('Page by page: 84 fails · 0 warnings · 167 passes');
  // A search counts the checks it finds; what they are on every page it does not say
  await open(`/audits/${id}?find=title`);
  expect((await until(() => $('[aria-label="Filter checks"]'))).textContent).not.toContain('page by page');
});
