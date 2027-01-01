// @vitest-environment jsdom
/**
 * Issues by folder, the history of issues and the groups of duplicates: every
 * word, row and control as a reader gets them, and every file in both apps.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { filesOf, tempDatabase, type PageOutcome } from '../src/storage/audits-db/test-fixtures.js';
import { forgetEntries } from './lib/entry-store.js';
import { formatDate } from './lib/format.js';
import { surfaces, offered } from './test-desktop.js';
import { $, back, choose, click, close, control, csvColumn, exported, failing, open, page, press, text, type, until, useApp, inMenu } from './test-app.js';
import { called, startOf, store, type StoredSite } from './test-site.js';

vi.mock('electron', async () => (await import('./test-desktop.js')).electron);

const { db, cleanup } = tempDatabase();
afterAll(cleanup);
useApp(() => db);
beforeEach(() => {
  localStorage.clear();
  forgetEntries();
  page.narrow = false;
});
afterEach(() => {
  failing.path = null;
  close();
});

const day = (n: number) => formatDate(startOf(n));
/** Of each check: the pages it failed on, those it warned on, and what the rest got */
type Found = { fail?: readonly string[]; warn?: readonly string[]; on?: readonly string[]; rest?: PageOutcome['status'] | null };
const checks = (urls: readonly string[], table: Record<string, Found>): StoredSite['rules'] => {
  const rules: StoredSite['rules'] = {};
  for (const [rule, { fail = [], warn = [], on = urls, rest = 'pass' }] of Object.entries(table)) {
    const outcomes = on.flatMap((pageUrl): PageOutcome[] => {
      const status = fail.includes(pageUrl) ? 'fail' : warn.includes(pageUrl) ? 'warn' : rest;
      return status ? [{ pageUrl, status, message: `${rule}: ${status}`, ...(status === 'not-measured' && { weight: 0 }) }] : [];
    });
    (rules[rule.startsWith('cwv') ? 'perf' : rule.split('-')[0]!] ??= {})[rule] = outcomes;
  }
  return rules;
};

const cellsOf = (row: Element) => [...row.children].map((cell) => cell.textContent!.replace(/\s+/g, ' ').trim());
const table = (id: string) => [...document.querySelectorAll(`#${id} > tbody > tr`)].map(cellsOf);
const headOf = (id: string, label: string) => [...document.querySelectorAll<HTMLElement>(`#${id} th button`)].find((one) => one.textContent!.replace(/[↑↓]/g, '').trim() === label)!;
const here = () => decodeURIComponent(window.location.search);
const screen = () => text('#screen')!;
const path = (link: Element | null | undefined) => link && decodeURIComponent(link.getAttribute('href')!);

// ─── By folder ──────────────────────────────────────────────────────────────

const V = 'https://views.test/';
const at = (one: string) => V + one;
const [TITLE, H1, CANONICAL, DEPTH, ADVICE] = ['core-title-length', 'core-h1-present', 'core-canonical-present', 'links-depth', 'geo-llms-txt'] as const;
/** Folders whose order is another one for every column, and other again the other way round */
const PLACES = {
  shop: ['shop/cheap', 'shop/hats/x', 'shop/hats/y', 'shop/shoes/a', 'shop/shoes/b', 'shop/shoes/c', 'shop/last'].map(at),
  news: ['news/a', 'news/b', 'news/c', 'news/d'].map(at),
  clean: ['clean/a', 'clean/b', 'clean/c', 'clean/d', 'clean/e'].map(at),
  cafe: ['caf%C3%A9/z'].map(at),
};
/** Not fetched; two of them in a folder where others were */
const DOWN = ['down/a', 'down/b', 'news/x', 'news/y'].map(at);
const HELP = ['https://help.views.test/p', 'https://help.views.test/q'];
const FETCHED = [V, ...Object.values(PLACES).flat(), ...HELP];
const [CHEAP, HAT, , SHOE_A, SHOE_B] = PLACES.shop as [string, string, string, string, string];
const FOLDERS = store(db, {
  site: V, day: 16,
  pages: [...FETCHED.map((url): [string] => [url]), ...DOWN.map((url): [string, object] => [url, { state: 'error', statusCode: 0, firstStatus: 0, error: 'timed out', indexability: 'error' }])],
  rules: checks(FETCHED, {
    [TITLE]: { fail: [SHOE_A, SHOE_B, ...PLACES.news.slice(0, 3)] },
    [H1]: { warn: [CHEAP, HAT, SHOE_A, ...PLACES.cafe, ...HELP] },
    [CANONICAL]: { warn: PLACES.cafe },
    // With the advice below, two fails on one page
    [DEPTH]: { fail: [HELP[0]!], warn: PLACES.cafe },
    [ADVICE]: { fail: [HELP[0]!], warn: [...PLACES.cafe, HELP[1]!] },
    'content-word-count': {},
    'cwv-lcp': { rest: 'not-measured' },
  }),
  advisory: [ADVICE],
});


/** 121 folders below one, of which 61 have an issue; and a page of its own that has it too */
const L = 'https://long.test/';
const FULL = Array.from({ length: 121 }, (_, i) => `${L}big/f${String(i).padStart(3, '0')}/p`);
const LONG_PAGES = [L, `${L}big/own`, ...FULL];
const LONG = store(db, { site: L, day: 16, pages: LONG_PAGES.map((url): [string] => [url]), rules: checks(LONG_PAGES, { [TITLE]: { fail: [`${L}big/own`, ...FULL.filter((_, i) => i % 2 === 0)] } }) });

const F = 'https://files.test/';
const USED = store(db, { site: F, day: 16, pages: ['', 'a', 'b', 'c'].map((path): [string] => [F + path]), rules: checks([F], { [TITLE]: {} }), used: filesOf(F) });

// ─── The history of issues ──────────────────────────────────────────────────

const T = 'https://trend.test/';
const P = Array.from({ length: 10 }, (_, i) => `${T}p${i}`);
const LCP = 'cwv-lcp', WORDS = 'content-word-count';
const trend = (n: number, urls: readonly string[], found: Record<string, Found>, more: Partial<StoredSite> = {}) =>
  store(db, { site: T, day: n, pages: urls.map((url): [string] => [url]), rules: checks(urls, found), advisory: [ADVICE], run: { crawl: true, maxPages: 100, concurrency: 1, measureCwv: true } as never, engine: '9.0.0', ...more });
const ALONE = trend(8, [T], { [TITLE]: { fail: [T] } }, { run: { crawl: false, maxPages: 1, concurrency: 1, measureCwv: true } as never });
const T1 = trend(10, P.slice(0, 6), { [TITLE]: { fail: P.slice(0, 1), warn: P.slice(1, 2) }, [H1]: { warn: P.slice(0, 5) }, [CANONICAL]: { warn: P.slice(0, 2) }, [ADVICE]: {}, [WORDS]: {} }, { run: { crawl: true, maxPages: 100, concurrency: 1, measureCwv: false } as never, engine: '8.9.0' });
const T2 = trend(12, P.slice(0, 3), { [TITLE]: { fail: P.slice(0, 1) }, [H1]: { warn: P.slice(0, 2) }, [CANONICAL]: {}, [ADVICE]: {}, [WORDS]: {} }, { status: 'interrupted' });
const EARLIER = [...P.slice(0, 7), `${T}gone`];
const T3 = trend(14, EARLIER, {
  [TITLE]: { fail: P.slice(0, 2), warn: P.slice(2, 3) }, [H1]: { warn: P.slice(0, 5) }, [CANONICAL]: { warn: P.slice(0, 3) }, [DEPTH]: { warn: P.slice(0, 7) }, [ADVICE]: { warn: P.slice(0, 1) }, [LCP]: { fail: P.slice(0, 4) }, [WORDS]: {},
});
const T4 = trend(16, P, {
  [TITLE]: { fail: P.slice(0, 3), warn: P.slice(3, 4) }, [H1]: { warn: P.slice(0, 1) }, [CANONICAL]: { warn: P.slice(0, 3) }, [DEPTH]: { warn: P.slice(0, 2), on: P.slice(0, 2) }, [ADVICE]: { warn: P.slice(0, 5) }, [LCP]: { rest: 'not-measured' }, [WORDS]: {},
});
const T5 = trend(18, P.slice(0, 4), { [TITLE]: { fail: P.slice(0, 1) }, [H1]: { warn: P.slice(0, 1) } }, { status: 'interrupted' });

// ─── Duplicates ─────────────────────────────────────────────────────────────

const D = 'https://twins.test/';
const to = (one: string) => D + one;
const SAME_TITLE = Array.from({ length: 30 }, (_, i) => to(`t/${String(i).padStart(2, '0')}`));
const TWIN = [to('copy/a'), to('copy/b'), to('copy/c')], NEAR = [to('near/a'), to('near/b'), to('near/c')], SAME_NEAR = [to('same/a'), to('same/b')];
const DUPLICATES = store(db, {
  site: D, day: 16,
  pages: [
    [D, { title: 'Home', inlinks: 40 }],
    ...SAME_TITLE.map((url, i): [string, object] => [url, { title: 'Shoes & hats', inlinks: 100 - i }]),
    [TWIN[0]!, { title: 'Copy a', contentHash: 'twin', inlinks: 1200 }], [TWIN[1]!, { title: 'Copy b', contentHash: 'twin', inlinks: 3, canonical: to('copy/b') }],
    [TWIN[2]!, { title: 'Copy c', contentHash: 'twin', inlinks: null, canonical: TWIN[0]!, indexability: 'canonicalised', indexabilityReason: 'its canonical names another page' }],
    [to('settled/a'), { title: 'Settled a', description: 'One and the same', inlinks: 5 }], [to('settled/b'), { title: 'Settled b', description: 'One and the same', canonical: to('settled/a'), indexability: 'canonicalised' }],
    [to('quiet/a'), { title: 'Quiet a', h1: 'Hello', inlinks: 5 }], [to('quiet/b'), { title: 'Quiet b', h1: 'Hello', indexability: 'noindex' }], [to('quiet/c'), { title: 'Quiet c', h1: 'Hello', indexability: 'blocked' }],
    [to('unsure/a'), { title: 'Unsure a', h1: 'Perhaps' }], [to('unsure/b'), { title: 'Unsure b', h1: 'Perhaps', indexability: null }],
    ...NEAR.map((url, i): [string, object] => [url, { title: `Near ${i}`, contentHash: `near ${i}` }]),
    ...SAME_NEAR.map((url, i): [string, object] => [url, { title: `Same ${i}`, contentHash: 'very same' }]),
    ...['old/1', 'old/2'].map((one, i): [string, object] => [to(one), { title: 'Copy a', firstStatus: 301, redirects: 1, finalUrl: i ? TWIN[0]! : TWIN[1]!, redirectTarget: i ? TWIN[0]! : TWIN[1]! }]),
    [to('old/3'), { title: 'Copy b', firstStatus: 301, redirects: 1, finalUrl: TWIN[1]!, redirectTarget: TWIN[1]! }],
    [to('list/1'), { title: 'List' }], [to('list/2'), { title: 'List' }],
  ],
  rules: checks([D, ...SAME_TITLE, ...TWIN, ...NEAR, ...SAME_NEAR, to('old/1'), to('old/3'), to('list/1'), to('list/2')], {
    'core-title-unique': { fail: [...SAME_TITLE, TWIN[0]!, to('old/1'), to('old/3')] },
    'content-duplicate-exact': { fail: TWIN },
    'content-duplicate-near': { fail: [NEAR[0]!, NEAR[1]!, SAME_NEAR[0]!], warn: [NEAR[2]!, SAME_NEAR[1]!] },
  }),
  details: { 'content-duplicate-near': {
    [NEAR[0]!]: { similarUrls: [NEAR[1]], similarities: [0.97] }, [NEAR[1]!]: { similarUrls: [NEAR[0], NEAR[2]], similarities: [0.97, 0.856] }, [NEAR[2]!]: { similarUrls: [NEAR[1]], similarities: [0.856] },
    [SAME_NEAR[0]!]: { similarUrls: [SAME_NEAR[1]], similarities: [1] }, [SAME_NEAR[1]!]: { similarUrls: [SAME_NEAR[0]], similarities: [1] },
  } },
});


/** Waits for both reads of a view: its list, and the audit with its checks, which the line under the heading or the error page has */
const read = (what: string) => until(() => (text('#screen h1 + *') || $('[role=alert] h1')) && !screen().includes(`Reading the ${what}`));
const label = (name: string) => $<HTMLElement>(`[aria-label="${name}"]`)!;
const pick = async (check: string) => {
  await click([...document.querySelectorAll<HTMLElement>('#screen [aria-haspopup=menu]')].find((one) => one.getAttribute('aria-label')!.startsWith('Check '))!);
  await click([...document.querySelectorAll<HTMLElement>('[role=menuitemradio]')].find((one) => one.dataset.label === (check.includes('-') ? called(check) : check))!);
};
/** The formats of an export, whichever screen it is on */
const inEveryFormat = async (address: string, name: string, view: string, auditId: string, what: string) => {
  const files: string[] = [];
  for (const [format, sign] of [['CSV', ','], ['CSV for Excel in Turkish', ';'], ['Tab-separated', '\t']] as const) {
    await open(address);
    await read(what);
    const file = await surfaces(db)[1]![1](name, format);
    expect(file.split('\r\n')[0]!.split(sign).length).toBeGreaterThan(10);
    files.push(offered());
  }
  const stem = `${new URL(db.getAudit(auditId)!.startUrl).host}-${view}-${auditId}`;
  expect(files).toEqual([`${stem}.csv`, `${stem}.csv`, `${stem}.tsv`]);
};

describe('issues by folder', () => {
  const EXPORT = 'Export CSV of every folder';
  const show = async (more = '', auditId = FOLDERS) => {
    // As in a new tab: nothing was opened yet
    forgetEntries();
    await open(`/audits/${auditId}/folders${more}`);
    await read('folders');
  };
  const opener = (folder: string) => document.getElementById(`folder-${folder}`) as HTMLElement | null;
  const link = (name: string, nth = 0) => [...document.querySelectorAll<HTMLElement>('#folder-table a')].filter((one) => one.textContent === name)[nth];
  const names = () => table('folder-table').map(([name]) => name!);

  it('has every number of a folder, of the folders in it, and of the pages in none', async () => {
    await show();
    expect([text('#screen h1'), text('#screen h1 + *')]).toEqual(['By folder', `views.test · ${day(16)} · 24 pages`]);
    // Two hosts: neither is opened on its own
    expect(table('folder-table')).toEqual([
      ['views.test', '22', '8', '44%', '5', '6 +1 advisory', '0.3', `${called(TITLE)} 5${called(H1)} 4`],
      ['help.views.test', '2', '2', '100%', '1 +1 advisory', '2 +1 advisory', '0.5', `${called(ADVICE)} 2${called(H1)} 2`],
    ]);
    await click(opener('views.test/')!);
    await click(opener('views.test/shop')!);
    expect(await until(() => !names().includes('Reading its folders…') && table('folder-table'))).toEqual([
      ['views.test', '22', '8', '44%', '5', '6 +1 advisory', '0.3', `${called(TITLE)} 5${called(H1)} 4`],
      ['/shop', '7', '4', '57%', '2', '3', '0.3', `${called(H1)} 3${called(TITLE)} 2`],
      ['/shoes', '3', '2', '67%', '2', '1', '0.7', `${called(TITLE)} 2${called(H1)} 1`],
      ['/hats', '2', '1', '50%', '0', '1', '0', `${called(H1)} 1`],
      ['Directly here', '2', '1', '', '0', '1', '', ''],
      ['/news', '6', '3', '75%', '3', '0', '0.8', `${called(TITLE)} 3`],
      ['/clean', '5', '0', '0%', '0', '0', '0', ''],
      // Of what was not fetched nothing is known, which is not that nothing is wrong
      ['/down', '2', '0', '–', '0', '0', '–', ''],
      ['/café', '1', '1', '100%', '0', '3 +1 advisory', '0', `${called(H1)} 1${called(CANONICAL)} 1`],
      ['Directly here', '1', '0', '', '0', '0', '', ''],
      ['help.views.test', '2', '2', '100%', '1 +1 advisory', '2 +1 advisory', '0.5', `${called(ADVICE)} 2${called(H1)} 2`],
    ]);
    expect(['views.test', '/shop', '/shoes', '/clean'].map((name) => link(name)!.closest('td')!.style.paddingLeft)).toEqual(['12px', '34px', '56px', '34px']);
    expect([opener('views.test/shop')!.getAttribute('aria-expanded'), opener('views.test/shop')!.getAttribute('aria-label'), opener('views.test/clean')]).toEqual(['true', 'Folders in https://views.test/shop'.replace('https://', ''), null]);
    await click(opener('views.test/shop')!);
    expect(names()).not.toContain('/hats');
    expect(opener('views.test/shop')!.getAttribute('aria-expanded')).toBe('false');
  });

  it.each([
    ['Folder', 'name', ['/café', '/clean', '/down', '/news', '/shop'], '-name'],
    ['Pages', '-pages', ['/shop', '/news', '/clean', '/down', '/café'], 'pages'],
    ['With an issue', '-affected', ['/shop', '/news', '/café', '/clean', '/down'], 'affected'],
    ['Share', '-share', ['/café', '/news', '/shop', '/clean', '/down'], 'share'],
    ['Fails', '-scored_fails', ['/news', '/shop', '/café', '/clean', '/down'], 'scored_fails'],
    ['Warnings', '-scored_warnings', ['/café', '/shop', '/clean', '/down', '/news'], 'scored_warnings'],
  ])('is ordered by %s, one way and the other, on the screen and in both files', async (column, first, order, second) => {
    // One that is neither, so that a press has something to do
    await show(first === '-pages' ? '?sort=name' : '?sort=-pages');
    await click(opener('views.test/')!);
    for (const [sort, expected, direction] of [[first, order, first.startsWith('-') ? 'descending' : 'ascending'], [second, null, second.startsWith('-') ? 'descending' : 'ascending']] as const) {
      await click(headOf('folder-table', column));
      await until(() => new URLSearchParams(window.location.search).get('sort') === sort && $('[aria-busy=false] #folder-table'));
      const shown = names().filter((name) => name.startsWith('/'));
      if (expected) expect(shown).toEqual(expected);
      else {
        // Those with the same number stay from A to Z
        const index = ['name', 'pages', 'affected', 'share', 'scored_fails', 'scored_warnings'].indexOf(second.replace('-', ''));
        const values = table('folder-table').filter(([name]) => name!.startsWith('/')).map((row) => (index === 0 ? row[0]! : row[index]! === '–' ? -1 : Number.parseInt(row[index]!, 10)));
        expect(values).toEqual([...values].sort((a, b) => (index === 0 ? String(b).localeCompare(String(a)) : Number(a) - Number(b))));
        expect(shown).not.toEqual(order);
      }
      expect($('#folder-table th[aria-sort]')!.getAttribute('aria-sort')).toBe(direction);
      expect($('#folder-table th[aria-sort]')!.textContent).toBe(`${column}${direction === 'descending' ? '↓' : '↑'}`);
      for (const [, save] of surfaces(db)) {
        const file = await save(EXPORT);
        expect(csvColumn(file, 'Folder').filter((_, i) => csvColumn(file, 'Level')[i] === '1').map(decodeURIComponent)).toEqual(shown);
      }
    }
  });

  it.each<[string, string, string[][]]>([
    ['a check', `?check=${H1}`, [['views.test', '22', '4', '22%', '0', '4'], ['help.views.test', '2', '2', '100%', '0', '2']]],
    ['a category', '?category=links', [['help.views.test', '2', '1', '50%', '1', '0', '0.5', `${called(DEPTH)} 1`], ['views.test', '22', '1', '6%', '0', '1', '0', `${called(DEPTH)} 1`]]],
    ['a check, those with an issue alone, by name', `?check=${TITLE}&affected=1&sort=-name`, [['views.test', '22', '5', '28%', '5', '0']]],
  ])('counts %s alone, on the screen and in both files', async (_by, narrowed, expected) => {
    await show(narrowed);
    expect(table('folder-table').filter(([name]) => name!.endsWith('views.test'))).toEqual(expected);
    for (const [, save] of surfaces(db)) {
      await show(narrowed);
      const file = await save(EXPORT);
      const column = (name: string) => csvColumn(file, name).filter((_, i) => csvColumn(file, 'Level')[i] === '0');
      expect(column('Host').map((host, i) => [host, column('Pages')[i], column('Pages with an issue')[i], column('Scored fails')[i], column('Scored warnings')[i]])).toEqual(expected.map(([name, pages, issue, , fails, warnings]) => [name, pages, issue, fails, warnings]));
    }
  });

  it('saves every folder at every level, with all that is known of it, whatever is open on the screen', async () => {
    for (const [, save] of surfaces(db)) {
      await show();
      const rows = (await save(EXPORT)).replace('\uFEFF', '').trimEnd().split('\r\n');
      expect(rows).toEqual([
        'Host,Folder,Level,Pages,Checked pages,Pages directly in it,Folders in it,Pages with an issue,Pages with fails,Pages with warnings,Fails,Warnings,Top checks,Scored fails,Advisory fails,Scored warnings,Advisory warnings',
        `views.test,/,0,22,18,1,5,8,5,4,5,7,"${TITLE} (5), ${H1} (4), ${CANONICAL} (1), ${DEPTH} (1), ${ADVICE} (1)",5,0,6,1`,
        `views.test,/shop,1,7,7,2,2,4,2,3,2,3,"${H1} (3), ${TITLE} (2)",2,0,3,0`,
        `views.test,/shop/shoes,2,3,3,3,0,2,2,1,2,1,"${TITLE} (2), ${H1} (1)",2,0,1,0`,
        `views.test,/shop/hats,2,2,2,2,0,1,0,1,0,1,${H1} (1),0,0,1,0`,
        `views.test,/news,1,6,4,6,0,3,3,0,3,0,${TITLE} (3),3,0,0,0`,
        'views.test,/clean,1,5,5,5,0,0,0,0,0,0,,0,0,0,0',
        'views.test,/down,1,2,0,2,0,0,0,0,0,0,,0,0,0,0',
        `views.test,/caf%C3%A9,1,1,1,1,0,1,0,1,0,4,"${H1} (1), ${CANONICAL} (1), ${DEPTH} (1), ${ADVICE} (1)",0,0,3,1`,
        `help.views.test,/,0,2,2,2,0,2,1,2,2,3,"${ADVICE} (2), ${H1} (2), ${DEPTH} (1)",1,1,2,1`,
      ]);
    }
  });

  it('saves for each spreadsheet, under a name that says what it is', () => inEveryFormat(`/audits/${FOLDERS}/folders`, EXPORT, 'folders', FOLDERS, 'folders'));

  it('leaves the folders without an issue out on request, says how many, and keeps that in the address', async () => {
    await show('?from=0');
    const box = () => $<HTMLInputElement>('#screen [type=checkbox]')!;
    expect([box().checked, box().closest('label')!.textContent]).toEqual([false, 'Only folders with an issue']);
    await click(box());
    await until(() => here() === '?affected=1' && $('[aria-busy=false] #folder-table'));
    await click(opener('views.test/')!);
    expect(names()).toEqual(['views.test', '/shop', '/news', '/café', '2 folders without an issue, left out', 'help.views.test']);
    for (const [, save] of surfaces(db)) expect(csvColumn(await save(EXPORT), 'Folder')).toEqual(['/', '/shop', '/shop/shoes', '/shop/hats', '/news', '/caf%C3%A9', '/']);
    await show('?affected=1');
    expect(box().checked).toBe(true);
    await click(box());
    await until(() => here() === '' && names().includes('/clean') === false && names().length > 1);
    await show(`?check=${LCP}&affected=1`);
    expect(screen()).toContain(`${called(LCP)}: an issue on 0 of the 0 pages it measured.`);
    expect(screen()).toContain(`No page was measured by ${LCP}: no issue there does not mean the pages are fine. No folder has a page with this issue. Show every folder`.replace('fine. No', 'fine.No'));
    expect(control('All 0 pages')).toBeUndefined();
    await click(control('Show every folder')!);
    await until(() => here() === `?check=${LCP}` && $('#folder-table'));
  });

  it('says what a chosen check found, and leads to its pages and its history', async () => {
    await show(`?check=${ADVICE}`);
    expect(screen()).toContain(`${called(ADVICE)}: an issue on 3 of the 20 pages it measured. It is advisory, and moves no score.All 3 pagesIts history`);
    expect([path(control('All 3 pages')), path(control('Its history'))]).toEqual([`/audits/${FOLDERS}/pages?f=issue=${ADVICE}`, `/audits/${FOLDERS}/history?check=${ADVICE}`]);
    await show(`?check=${CANONICAL}`);
    expect(screen()).toContain(`${called(CANONICAL)}: an issue on 1 of the 20 pages it measured.The pageIts history`);
  });

  it('says which checks are worth asking about, those that fail first, and counts the one that is pressed', async () => {
    await show('?from=50');
    const offers = () => [...document.querySelectorAll<HTMLElement>('#screen .btn[title*=": on "]')].map((one) => [one.textContent, one.title]);
    expect(offers()).toEqual([[`${called(TITLE)}5`, `${TITLE}: on 5 of 20 pages`], [`${called(H1)}6`, `${H1}: on 6 of 20 pages`]]);
    expect(screen()).toContain('Every check is counted, so nearly every folder has an issue. See where one is:');
    expect(screen()).toContain('The list ends before this place. Go to its start');
    await click(control(`${called(H1)}6`)!);
    await until(() => here() === `?check=${H1}`);
    await show('?category=core');
    expect(screen()).toContain('Every check of Core is counted. See where one is:');
    expect(offers()).toHaveLength(2);
    expect(screen()).not.toContain('Advisory');
    await show('?category=links');
    expect([offers(), screen().includes('See where')]).toEqual([[], false]);
    await show('?from=50');
    await click(control('Go to its start')!);
    await until(() => here() === '' && $('#folder-table'));
  });

  it('is asked for a check or a category from its menus, which start the list over', async () => {
    await show('?from=50&sort=name&affected=1');
    await click(label('Check Every check'));
    const items = () => [...document.querySelectorAll<HTMLElement>('[role=menuitemradio]')].map((one) => [one.dataset.label, one.querySelector('.figure')?.textContent ?? null, one.getAttribute('aria-checked')]);
    // The widest first, by fails and warnings together
    expect(items()).toEqual([['Every check', null, 'true'], [called(H1), '6', 'false'], [called(TITLE), '5', 'false'], [called(ADVICE), '3', 'false'], [called(DEPTH), '2', 'false'], [called(CANONICAL), '1', 'false']]);
    // By the check's own name and id too, which its line does not have
    await type(label('Find a check') as HTMLInputElement, 'TITLE-LENGTH');
    expect(items().map(([name]) => name)).toEqual([called(TITLE)]);
    await click($<HTMLElement>('[role=menuitemradio]')!);
    await until(() => here() === `?check=${TITLE}&affected=1` || here() === `?affected=1&check=${TITLE}`);
    expect(label(`Check ${called(TITLE)}`).textContent).toBe(`Check ${called(TITLE)}`);
    const select = () => label('Category') as unknown as HTMLSelectElement;
    expect([...select().options].map((one) => [one.value, one.text])).toEqual([['', 'All categories'], ['geo', 'AI/GEO Readiness'], ['core', 'Core'], ['links', 'Links']]);
    await choose(select(), 'links');
    await until(() => here() === '?affected=1&category=links');
    expect(select().value).toBe('links');
    await click(label('Check Every check'));
    expect(items().map(([name]) => name)).toEqual(['Every check', called(DEPTH)]);
    await click($<HTMLElement>('[role=menuitemradio]')!);
    await choose(select(), '');
    await until(() => here() === '?affected=1');
  });

  it('counts a check that is pressed in a row, and has two of them there', async () => {
    await show('?sort=name');
    const button = control(`${called(H1)} 2`)!;
    expect(button.title).toBe(`${called(H1)}\nCount this check alone: ${H1}`);
    await click(button);
    await until(() => here() === `?check=${H1}` && headOf('folder-table', 'With an issue').closest('th')!.hasAttribute('aria-sort'));
    expect([...document.querySelectorAll('#folder-table th')].at(-1)!.textContent).toContain('Warnings');
  });

  it('leads from a folder to the pages in it, with the issue where one of them has it', async () => {
    const targets = async (narrowed: string) => {
      await show(narrowed);
      await click(opener('views.test/')!);
      return ['/shop', '/clean', '/café'].map((name) => [path(link(name))!.split('?')[1], link(name)!.title]);
    };
    expect(await targets('')).toEqual([['f=folder=views.test/shop', 'The pages of views.test/shop'], ['f=folder=views.test/clean', 'The pages of views.test/clean'], ['f=folder=views.test/caf%C3%A9', 'The pages of views.test/café']]);
    expect((await targets(`?check=${H1}`)).map(([to]) => to)).toEqual([`f=folder=views.test/shop&f=issue=${H1}`, 'f=folder=views.test/clean', `f=folder=views.test/caf%C3%A9&f=issue=${H1}`]);
    expect((await targets('?category=core')).map(([to]) => to)).toEqual([`f=folder=views.test/shop&f=issue=${H1},${TITLE},${CANONICAL}`, 'f=folder=views.test/clean', `f=folder=views.test/caf%C3%A9&f=issue=${H1},${TITLE},${CANONICAL}`]);
    await click(link('/shop')!);
    await until(() => screen().includes('4 of 24 pages'));
    // What was opened is open again after Back
    await back();
    await until(() => names().includes('/shop'));
    await show();
    expect(names()).not.toContain('/shop');
  });

  it('reads more of a long list of folders, each of them once, and says what is not known until then', async () => {
    await show('?sort=name', LONG);
    // One host: it is opened on its own
    expect(names()).toEqual(['long.test', '/big', 'Directly here']);
    await click(opener('long.test/big')!);
    const below = () => names().filter((name) => /^\/f\d/.test(name));
    await until(() => below().length === 50);
    expect(table('folder-table').slice(-3)).toEqual([['Show more of its 121 folders'], ['Directly here', '1', '–', '', '–', '–', '', ''], ['Directly here', '1', '0', '', '0', '0', '', '']]);
    await click(control('Show more of its 121 folders')!);
    await until(() => below().length === 100);
    await click(control('Show more of its 121 folders')!);
    await until(() => below().length === 121);
    expect(below()).toEqual(FULL.map((url) => `/${url.split('/')[4]}`));
    expect(table('folder-table').at(-2)).toEqual(['Directly here', '1', '1', '', '1', '0', '', '']);
    await show('?sort=-name&affected=1', LONG);
    await click(opener('long.test/big')!);
    await until(() => below().length === 50);
    expect(names().some((name) => name.includes('left out'))).toBe(false);
    await click(control('Show more of its 61 folders')!);
    await until(() => below().length === 61);
    expect(names().slice(-2)).toEqual(['60 folders without an issue, left out', 'Directly here']);
  });

  it('says what could not be read, of a folder or of them all, and reads it again on request', async () => {
    await show('?sort=name', LONG);
    failing.path = /folders\?.*folder=long/;
    await click(opener('long.test/big')!);
    await until(() => names().some((name) => name === 'Its folders could not be read: database is locked Try again'));
    failing.path = null;
    await click(control('Try again')!);
    await until(() => control('Show more of its 121 folders'));
    for (const [narrowed, way] of [['?sort=name', 'Try again'], [`?check=${H1}&sort=name`, 'Count every check'], ['?category=core', 'Count every check'], ['?from=50', 'Count every check']] as const) {
      failing.path = /folders/;
      await show(narrowed);
      expect(text('#screen [role=alert]')).toBe(`The folders could not be read: database is locked ${way}`);
      failing.path = null;
      await click(control(way)!);
      await until(() => $('#folder-table'));
      expect(here()).toBe(way === 'Try again' ? narrowed : '');
    }
    await show('?check=no-such');
    expect(text('#screen [role=alert]')).toContain('This audit did not run a check "no-such".');
  });

  it('has a place in the menu of the audit', async () => {
    await show();
    const at = (view: string) => `/audits/${FOLDERS}${view}`;
    await until(() => inMenu('By folder'));
    expect([...document.querySelectorAll('.audit-menu-item')].map((one) => [one.firstElementChild!.textContent, path(one), one.getAttribute('aria-current')])).toEqual([
      ['Report', at(''), null], ['Overview', at('/overview'), null], ['All pages', at('/pages'), null], ['All links', at('/links'), null], ['All files', at('/files'), null], ['By folder', at('/folders'), 'page'], ['Duplicate groups', at('/duplicates'), null], ['Issue history', at('/history'), null], ['Compare', `/compare/${FOLDERS}`, null],
    ]);
    // One page is in one folder and a duplicate of nothing
    await open(`/audits/${ALONE}/history`);
    await read('audits');
    expect([...document.querySelectorAll('.audit-menu-item')].map((one) => one.firstElementChild!.textContent)).toEqual(['Report', 'All pages', 'All links', 'All files', 'Issue history', 'Compare']);
    await open('/audits/2020-01-01-aaaaaa/folders');
    await until(() => /not (stored|found)|no such|no longer/i.test(document.body.textContent!));
    expect($('[aria-label="Views of this audit"]')).toBeNull();
  });
});

describe('the history of every check', () => {
  const EXPORT = 'Export CSV of these checks, audit by audit';
  const show = async (more = '', auditId = T4) => {
    await open(`/audits/${auditId}/history${more}`);
    await read('audits');
  };
  const ids = () => [...document.querySelectorAll('#history-table tbody a[href*="check="]')].filter((one) => one.className.includes('font-medium'))  .map((one) => new URL(one.getAttribute('href')!, T).searchParams.get('check')!);
  const params = () => new URLSearchParams(window.location.search);

  it('has a check a row, with what it was, what it is and the difference', async () => {
    await show();
    expect(text('#screen h1')).toBe('Issue history');
    expect(screen()).toContain('6 checks with an issue in the last 4 audits.');
    const named = (rule: string) => `${called(rule)}${rule} · ${rule}`;
    expect(table('history-table')).toEqual([
      [`${called(ADVICE)}${ADVICE} · ${ADVICE} · advisory`, '', '1', '5', '+4', '50%', 'AI/GEO Readiness'],
      [named(TITLE), '', '3', '4', '+1', '40%', 'Core'],
      [named(CANONICAL), '', '3', '3', '0', '30%', 'Core'],
      [named(DEPTH), '', '7', '2', '−5', '100%', 'Links'],
      [named(H1), '', '5', '1', '−4', '10%', 'Core'],
      [named(LCP), '', '4', '–', '–', '–', 'Performance'],
    ]);
    expect([...document.querySelectorAll<HTMLElement>('#history-table tbody td:nth-child(4)')].map((one) => one.title)).toEqual(['', '', '', '', '', 'It could measure no page']);
    expect([...document.querySelectorAll('#history-table svg')].map((one) => one.getAttribute('aria-label')).slice(1, 4)).toEqual([
      'Pages, audit by audit: 2, 1 (interrupted), 3, 4', 'Pages, audit by audit: 2, 0 (interrupted), 3, 3', 'Pages, audit by audit: no reading, no reading (interrupted), 7, 2',
    ]);
    expect([...document.querySelectorAll('#history-table th')].map((one) => one.textContent)).toEqual(['Check', 'Pages with it, by audit', 'Nov 14', 'This audit↓', 'Difference', 'Share', 'Category']);
    expect(screen()).toContain('Fewer pages with an issue is not the same as pages fixed: a page may be gone, or not crawled this time. Compare tells the two apart, page by page. Not in this list: 1 audit of a single page.');
  });

  it.each([
    ['Check', 'name', [H1, TITLE, CANONICAL, LCP, ADVICE, DEPTH].sort((a, b) => called(a).localeCompare(called(b))), '-name'],
    ['Nov 14', '-before', [DEPTH, H1, LCP, CANONICAL, TITLE, ADVICE], 'before'],
    ['This audit', '-now', [ADVICE, TITLE, CANONICAL, DEPTH, H1, LCP], 'now'],
    ['Difference', '-change', [ADVICE, TITLE, CANONICAL, H1, DEPTH, LCP], 'change'],
    ['Share', '-share', [DEPTH, ADVICE, TITLE, CANONICAL, H1, LCP], 'share'],
  ])('is ordered by %s, one way and the other, and one without a number is last both ways', async (column, first, order, second) => {
    await show(first === 'name' ? '' : '?sort=name');
    await click(headOf('history-table', column));
    expect([params().get('sort'), ids(), $('#history-table th[aria-sort]')!.getAttribute('aria-sort')]).toEqual([first, order, first === 'name' ? 'ascending' : 'descending']);
    await click(headOf('history-table', column));
    const number = order.slice(0, -1).reverse();
    // Those with as many stay from A to Z
    const other = first === 'name' ? [...order].reverse() : first === '-before' ? [ADVICE, CANONICAL, TITLE, LCP, H1, DEPTH] : [...number, LCP];
    expect([params().get('sort'), ids(), $('#history-table th[aria-sort]')!.getAttribute('aria-sort')]).toEqual([second, other, first === 'name' ? 'descending' : 'ascending']);
    await show(`?sort=${second}`);
    expect(ids()).toEqual(other);
  });

  it('is narrowed by a search and by a category, which are taken away together', async () => {
    await show('?from=1&sort=name');
    await choose(label('Category') as unknown as HTMLSelectElement, 'core');
    expect([ids(), here()]).toEqual([[CANONICAL, H1, TITLE], '?sort=name&category=core']);
    expect(screen()).toContain('3 checks with an issue');
    await type(label('Find a check by name or id') as HTMLInputElement, ' H1-PRESENT ');
    await until(() => params().get('q'));
    expect(ids()).toEqual([H1]);
    expect(screen()).toContain('1 check with an issue');
    await type(label('Find a check by name or id') as HTMLInputElement, 'zz');
    await until(() => screen().includes('No check matches. Show every check'));
    await click(control('Show every check')!);
    expect([ids().length, here()]).toEqual([6, '?sort=name']);
  });

  it('leads from a row, and from its name, to the history of the check', async () => {
    await show();
    expect(path(document.querySelector('#history-table tbody a'))).toBe(`/audits/${T4}/history?check=${ADVICE}`);
    await click($('#history-table tbody tr:nth-child(2) td:last-child')!);
    await until(() => text('#screen h1') === `Issue history: ${called(TITLE)}`);
    await back();
    await until(() => $('#history-table'));
  });

  it('is saved check by check and audit by audit, with what each is held against', async () => {
    for (const [, save] of surfaces(db)) {
      await show('?category=links');
      expect((await save(EXPORT)).replace('\uFEFF', '').trimEnd().split('\r\n')).toEqual([
        'Check,Rule ID,Category,Advisory,Audit,Started,Status,Pages in the audit,Pages checked,Pages with an issue,Fail,Warn,Share,Held against,Difference,Comparable,Engine',
        `${DEPTH},${DEPTH},links,no,${T4},${startOf(16)},completed,10,2,2,0,2,1,${T3},-5,yes,9.0.0`,
        `${DEPTH},${DEPTH},links,no,${T3},${startOf(14)},completed,8,8,7,0,7,0.875,${T1},,no,9.0.0`,
        `${DEPTH},${DEPTH},links,no,${T2},${startOf(12)},interrupted,3,,,,,,,,,9.0.0`,
        `${DEPTH},${DEPTH},links,no,${T1},${startOf(10)},completed,6,,,,,,,,,8.9.0`,
      ]);
      await show('?category=geo');
      expect(csvColumn(await save(EXPORT), 'Advisory')).toEqual(['yes', 'yes', 'yes', 'yes']);
      // A check that never had an issue is in neither
      await show();
      expect([...new Set(csvColumn(await save(EXPORT), 'Rule ID'))].sort()).toEqual([...ids()].sort());
    }
  });

  it('saves for each spreadsheet, under a name that says what it is', () => inEveryFormat(`/audits/${T4}/history`, EXPORT, 'history', T4, 'audits'));

  it('says what an interrupted audit, a first one and one page alone are', async () => {
    await show('', T5);
    expect(screen()).toContain('2 checks with an issue in the last 5 audits. This audit was interrupted, so its numbers are of a part of the site.');
    // A part of the site is not fewer pages
    expect(table('history-table').map((row) => row.slice(2, 6))).toEqual([['1', '1', '–', '25%'], ['4', '1', '–', '25%']]);
    await show('', T1);
    expect(screen()).toContain('This is the first stored crawl of trend.test. The next one gives its issues a history.');
    expect([headOf('history-table', 'Before') !== undefined, table('history-table')[0]!.slice(2, 5)]).toEqual([true, ['–', '5', '–']]);
    await show('', ALONE);
    expect(screen()).toContain('This is the first stored single-page audit of trend.test. The next one gives its issues a history.');
    expect(screen()).not.toContain('Not in this list');
  });

  it('is asked for a check from its menu, and for every check again', async () => {
    await show('?from=1&category=core');
    await pick(H1);
    await until(() => text('#screen h1') === `Issue history: ${called(H1)}`);
    expect(here()).toBe(`?check=${H1}`);
    await pick('Every check');
    await until(() => $('#history-table'));
    expect(here()).toBe('');
  });

  it('goes through more checks than a page holds', async () => {
    const many = 'https://checks.test/';
    const rules = checks([many], Object.fromEntries(Array.from({ length: 130 }, (_, i) => [`core-check-${String(i).padStart(3, '0')}`, { fail: [many] }])));
    const auditId = store(db, { site: many, day: 16, pages: [[many], [`${many}a`]], rules });
    await show('', auditId);
    expect([ids().length, screen().includes('1–100 of 130')]).toEqual([100, true]);
    await click(control('Next')!);
    expect([ids(), here(), screen().includes('101–130 of 130')]).toEqual([Array.from({ length: 30 }, (_, i) => `core-check-${100 + i}`), '?from=100', true]);
    await click(control('Previous')!);
    expect([ids()[0], here()]).toEqual(['core-check-000', '']);
    expect(new Set(csvColumn(await exported(EXPORT), 'Rule ID')).size).toBe(130);
  });
});

describe('the history of one check', () => {
  const EXPORT = 'Export CSV of this check, audit by audit';
  const show = async (check: string, more = '', auditId = T4) => {
    await open(`/audits/${auditId}/history?check=${check}${more}`);
    await read('audits');
  };
  const readings = () => [...document.querySelectorAll('.table-sticky tbody tr')].map(cellsOf);
  const PART = (pages: number) => `Interrupted after ${pages} pages: a part of the site, and never what a later audit is held against.`;

  it('has an audit a row, the newest first, each against the completed one before it', async () => {
    await show(TITLE);
    expect(readings()).toEqual([
      [`${day(16)}This audit`, '10', '3', '1', '40%', '+1 page · 1 of its pages not checked this time · 3 checked for the first time Compare'],
      [day(14), '8', '2', '1', '38%', '+1 page · 2 checked for the first time · Core Web Vitals: false → true · engine 9.0.0 Compare'],
      [day(12), '3', '1', '0', '33%', PART(3)],
      [day(10), '6', '1', '1', '33%', 'The first in this list'],
    ]);
    expect([...document.querySelectorAll('.table-sticky a')].map(path)).toEqual([
      `/audits/${T4}`, `/compare/${T4}/${T3}?rule=${TITLE}`, `/audits/${T3}`, `/compare/${T3}/${T1}?rule=${TITLE}`, `/audits/${T2}`, `/audits/${T1}`,
    ]);
    await show(CANONICAL);
    expect(readings()[0]![5]).toMatch(/^As many pages · /);
    await show(H1);
    expect([readings()[0]![5]!.split(' · ')[0], readings()[1]![5]!.split(' · ')[0]]).toEqual(['−4 pages', 'As many pages']);
    await show(TITLE, '', T5);
    expect(readings()[0]).toEqual([`${day(18)}This audit`, '4', '1', '0', '25%', PART(4)]);
    // The later ones of a site are not in the history up to an audit
    await show(TITLE, '', T3);
    expect(readings().map(([name]) => name)).toEqual([`${day(14)}This audit`, day(12), day(10)]);
  });

  it('says why there is no number where there is none', async () => {
    await show(LCP);
    expect(readings()).toEqual([
      [`${day(16)}This audit`, '–', 'It could measure no page', 'No number to hold it against · 1 of its pages not checked this time · 3 checked for the first time Compare'],
      [day(14), '8', '4', '0', '50%', 'No number to hold it against · 2 checked for the first time · Core Web Vitals: false → true · engine 9.0.0 Compare'],
      [day(12), '–', 'This audit did not run the check', PART(3)],
      [day(10), '–', 'This audit did not run the check', 'The first in this list'],
    ]);
  });

  it('draws it: a column an audit, the fails and the warnings each on their own, and no number where there is none', async () => {
    await show(TITLE);
    const drawn = (series: string) => [...document.querySelectorAll(`[data-series=${series}] .chart-columns > li`)].map((one) => [path(one.querySelector('a')), one.querySelector('a')!.getAttribute('aria-label')]);
    const legend = () => [...document.querySelectorAll('[aria-label=Chart] .status')].map((one) => one.textContent);
    expect(legend()).toEqual(['Pages that fail', 'Pages with a warning', '“part”: an interrupted audit, which read a part of the site']);
    expect(drawn('fail')).toEqual([[`/audits/${T1}`, 'Nov 10: 1 page'], [`/audits/${T2}`, 'Nov 12 part: 1 page'], [`/audits/${T3}`, 'Nov 14: 2 pages'], [`/audits/${T4}`, 'Nov 16: 3 pages']]);
    // A 0 that was measured is written
    expect(drawn('warn').map(([, label]) => label)).toEqual(['Nov 10: 1 page', 'Nov 12 part: 0 pages', 'Nov 14: 1 page', 'Nov 16: 1 page']);
    expect(screen()).toContain(`From these audits on the numbers do not compare with those before: ${day(14)} (Core Web Vitals: false → true).`);
    // By its share it is another drawing, kept in the address
    const SHARES = ['16.7', '33.3', '25', '30'].map((share) => `${share} % of the pages checked`);
    await click(control('Share of pages checked')!);
    expect([here(), drawn('fail').map(([, label]) => label!.split(': ')[1]), legend()[0]]).toEqual([`?check=${TITLE}&by=share`, SHARES, 'Share of the pages checked that fail']);
    await show(TITLE, '&by=share');
    expect(drawn('fail').map(([, label]) => label!.split(': ')[1])).toEqual(SHARES);
    await click(control('Pages', $('[role=group][aria-label=Count], [role=radiogroup][aria-label=Count]')!)!);
    expect(here()).toBe(`?check=${TITLE}`);
    await show(DEPTH);
    // One that only warns has no row of fails; an audit that did not run it has no number
    expect([legend()[0], drawn('fail'), drawn('warn').map(([, label]) => label!.split(': ')[1])]).toEqual(['Pages with a warning', [], ['not measured', 'not measured', '7 pages', '2 pages']]);
  });

  it('leads to where the issue is, and to its groups when it is one of duplicates', async () => {
    await show(TITLE);
    expect(path(control('Where is this?'))).toBe(`/audits/${T4}/folders?check=${TITLE}`);
    expect(control('Groups of duplicates')).toBeUndefined();
    for (const [check, kind] of [['core-title-unique', 'title'], ['content-duplicate-exact', 'content'], ['content-duplicate-near', 'near']]) {
      await show(check!, '', DUPLICATES);
      expect(path(control('Groups of duplicates'))).toBe(`/audits/${DUPLICATES}/duplicates?kind=${kind}`);
    }
    expect(screen()).toContain('This is the first stored crawl of twins.test. The next one gives it a history.');
    await show(TITLE, '', ALONE);
    expect([control('Where is this?'), screen().includes('This is the first stored single-page audit of trend.test. The next one gives it a history.')]).toEqual([undefined, true]);
    expect([...document.querySelectorAll('[aria-label=Chart] a')].map((one) => one.getAttribute('aria-label'))).toEqual(['Nov 8: 1 page']);
  });

  it('is saved alone, and says what could not be read', async () => {
    for (const [, save] of surfaces(db)) {
      await show(LCP);
      const file = await save(EXPORT);
      expect([csvColumn(file, 'Rule ID'), csvColumn(file, 'Pages checked'), csvColumn(file, 'Pages with an issue'), csvColumn(file, 'Difference')]).toEqual([[LCP, LCP, LCP, LCP], ['0', '8', '', ''], ['', '4', '', ''], ['', '', '', '']]);
    }
    await show('no-such');
    expect(text('#screen [role=alert]')).toBe('The history could not be read: This audit did not run a check "no-such". Show every check');
    await click(control(EXPORT)!);
    expect($<HTMLButtonElement>('[role=menuitem]')!.disabled).toBe(true);
    await press('Escape');
    await click(control('Show every check')!);
    await until(() => $('#history-table'));
    failing.path = /history\?.*affected/;
    await open(`/audits/${T4}/history`);
    await until(() => text('#screen [role=alert]') === 'The history could not be read: database is locked Try again');
    failing.path = null;
    await click(control('Try again')!);
    await until(() => $('#history-table'));
  });
});

describe('groups of duplicates', () => {
  const EXPORT = 'Export CSV of the pages in these groups';
  const show = async (more = '') => {
    await open(`/audits/${DUPLICATES}/duplicates${more}`);
    await read('groups');
  };
  const field = (name: string) => label(name) as unknown as HTMLSelectElement;
  const counts = (name: string) => [...field(name).options].map((one) => one.text);
  const chosen = (name: string) => field(name).selectedOptions[0]!.text;
  const pick = (name: string, starts: string) => choose(field(name), [...field(name).options].find((one) => one.text.startsWith(starts))!.value);
  const bar = () => [...document.querySelectorAll<HTMLElement>('.list-bar .chart-key > li')].map((one) => [one.dataset.part!, Number(one.querySelector('.font-medium')!.textContent)] as const);
  const groups = () => table('groups').filter((row) => row.length === 5).map((row) => row.slice(0, 4));
  const opener = (nth: number) => document.querySelectorAll<HTMLElement>('#groups [aria-expanded]')[nth]!;
  const members = () => [...document.querySelectorAll('#groups table tbody tr')].map(cellsOf);
  const [KIND, STATE] = ['What is the same', 'State'];

  const ALL = [
    ['Same title', 'Shoes & hats', '30', 'Openall can be indexed'],
    ['Same content', `${TWIN[0]}and 2 more`, '3', 'Open2 can be indexed'],
    ['Similar content', `${NEAR[0]}and 2 more`, '3', 'Openall can be indexed'],
    ['Same content', `${SAME_NEAR[0]}and 1 more`, '2', 'Openall can be indexed'],
    ['Similar contentand the very same text', `${SAME_NEAR[0]}and 1 more`, '2', 'Openall can be indexed'],
    ['Same title', 'List', '2', 'Openall can be indexed'],
    ['Same H1', 'Perhaps', '2', 'Not known'],
    ['Same meta description', `One and the same→ ${to('settled/a')}`, '2', 'Settled by a canonical'],
    ['Same H1', 'Hello', '3', 'Not competing'],
  ];

  it('are listed with what they share, how many they are and whether there is something to do', async () => {
    await show();
    expect([text('#screen h1'), groups()]).toEqual(['Duplicate groups', ALL]);
    expect(screen()).toContain('9 groups, 6 of them open, open ones first');
    const states = [...document.querySelectorAll<HTMLElement>('#groups > tbody > tr > td:nth-child(4)')].map((cell) => [cell.querySelector('.status')!.textContent, cell.title]);
    const [open, settled, quiet, unknown] = [['Open', 'Two or more of its pages can be indexed'], ['Settled by a canonical', 'Every page names the same canonical'], ['Not competing', 'At most one of its pages can be indexed'], ['Not known', 'The audit did not store what would tell']];
    expect(states).toEqual([open, open, open, open, open, open, unknown, settled, quiet]);
    expect(counts(KIND)).toEqual(['Every kind 9', 'Same content 2', 'Similar content 2', 'Same title 2', 'Same meta description 1', 'Same H1 2']);
    expect(counts(STATE)).toEqual(['Any state 9', 'Open 6', 'Settled by a canonical 1', 'Not competing 1', 'Not known 1']);
    expect([chosen(KIND), chosen(STATE)]).toEqual(['Every kind 9', 'Any state 9']);
    expect(text('#screen details')).toBe('Why this check counts more pages than the groups havecore-title-unique also counts 2 URLs that only redirect, and 1 page whose only double is such a URL.None of those is in a group: a URL that redirects is the page it leads to, not a double of it.');
  });

  it('are narrowed by kind and by state, and each count is of what the other leaves', async () => {
    await show('?from=1&open=x');
    await pick(KIND, 'Same H1');
    await until(() => here() === '?kind=h1' && groups().length === 2);
    expect(groups()).toEqual([ALL[6], ALL[8]]);
    expect([counts(STATE), chosen(KIND), $('#screen details')]).toEqual([['Any state 2', 'Not competing 1', 'Not known 1'], 'Same H1 2', null]);
    await pick(STATE, 'Not competing');
    await until(() => here() === '?kind=h1&state=not-competing' && groups().length === 1);
    expect([groups(), screen().includes('1 group. At most one of its pages can be indexed.What'), counts(KIND)]).toEqual([[ALL[8]], true, ['Every kind 1', 'Same content 0', 'Similar content 0', 'Same title 0', 'Same meta description 0', 'Same H1 1']]);
    await pick(KIND, 'Every kind');
    await pick(STATE, 'Settled');
    await until(() => here() === '?state=canonicalised' && groups()[0]?.[3] === 'Settled by a canonical');
    expect(groups()).toEqual([ALL[7]]);
    await pick(STATE, 'Any state');
    await until(() => here() === '' && groups().length === 9);
  });

  it('are as many in each state as the bar says, and Back undoes it', async () => {
    for (const [narrowed, kept] of [['', []], ['?kind=h1', ['kind']], ['?kind=title&q=HATS', ['kind']]] as const) {
      await show(narrowed);
      const found = bar();
      expect(found.reduce((sum, [, n]) => sum + n, 0)).toBe(narrowed ? 2 : 9);
      for (const [state, n] of found) {
        await click($(`.list-bar [data-part="${state}"] a`)!);
        await until(() => new URLSearchParams(here()).get('state') === state && $('[aria-busy=false] > #groups') && screen().includes(`${n} group${n === 1 ? '' : 's'}. `));
        expect([groups().length, [...new URLSearchParams(here()).keys()], bar()]).toEqual([n, [...kept, 'state'], found]);
        await back();
        await until(() => here() === narrowed);
      }
    }
  });

  it('are found by a URL or by what they share, wherever the list was, and all listed again on request', async () => {
    await show('?from=1&kind=title');
    const search = () => label('Find groups by a URL or by the text they share') as HTMLInputElement;
    await type(search(), 'HATS');
    await until(() => here() === '?kind=title&q=HATS' && groups()[0]?.[1] === 'Shoes & hats');
    // The counts are of the audit, so not beside a search
    expect([counts(KIND)[1], counts(STATE)[0], groups()]).toEqual(['Same content', 'Any state', [ALL[0]]]);
    await type(search(), '/near/b');
    await until(() => screen().includes('0 groupsNo group matches. Show every group'));
    await click(control('Show every group')!);
    await until(() => here() === '' && groups().length === 9);
    await type(search(), '/near/b');
    await until(() => groups().length === 1);
    expect(groups()).toEqual([ALL[2]]);
    await show('?from=50');
    await until(() => screen().includes('9 groups, 6 of them open, open ones firstThe list ends before this place. Go to its start'));
    await click(control('Go to its start')!);
    await until(() => here() === '' && groups().length === 9);
  });

  it('are those of one page when asked for it, and of the page a URL redirects to, until that is taken away', async () => {
    for (const url of [TWIN[1]!, to('old/2')]) {
      await show(`?url=${encodeURIComponent(url)}`);
      expect(groups()).toEqual([ALL[1]]);
      const chip = control(`Remove the filter: groups with ${url}`)!;
      expect([chip.textContent, chip.title, counts(STATE)[0]]).toEqual([`With ${url}×`, url, 'Any state']);
      await click(chip);
      await until(() => here() === '' && groups().length === 9);
    }
  });

  it('open to their pages, a group at a time, each page with what tells it apart', async () => {
    await show();
    await click(opener(1));
    await until(() => members().length === 3);
    const id = new URLSearchParams(window.location.search).get('open');
    expect([...document.querySelectorAll('#groups table th')].map((one) => one.textContent)).toEqual(['Page', 'Status', 'Indexability', 'Canonical', 'Inlinks']);
    expect(members()).toEqual([
      [`${TWIN[0]}1 URL redirects here`, '200', 'Indexable', 'none', '1,200'],
      [`${TWIN[1]}2 URLs redirect here`, '200', 'Indexable', 'itself', '3'],
      [TWIN[2], '200', 'Canonical elsewhere', TWIN[0], '–'],
    ]);
    expect([...document.querySelectorAll('#groups table a')].map(path)).toEqual([...TWIN, TWIN[0]].map((url) => `/audits/${DUPLICATES}/pages?page=${url}`));
    // Of similar ones, how alike they are
    await click(opener(2));
    await until(() => members()[0]?.length === 6);
    expect([members().map((row) => [row[0], row[4]]), document.querySelectorAll('#groups table').length]).toEqual([[[NEAR[0], '97%'], [NEAR[1], '97%'], [NEAR[2], '86%']], 1]);
    expect(screen()).toContain('Its pages are linked one through the other, so two of them need not be alike. Similarity is to the closest page of the group.');
    await click(opener(4));
    await until(() => members()[0]?.[4] === '100%');
    expect(screen()).not.toContain('Its pages are linked');
    await click(opener(6));
    await until(() => members()[1]?.[0] === to('unsure/b'));
    expect(members()[1]!.slice(1, 4)).toEqual(['200', '–', '–']);
    await click(opener(8));
    await until(() => members().length === 3 && members()[1]![2] === 'Noindex');
    expect(members()[2]![2]).toBe('Blocked by robots.txt');
    // A press anywhere on the row closes it again
    await click($('#groups > tbody > tr:nth-child(9) > td:nth-child(3)')!);
    expect([here(), members()]).toEqual(['', []]);
    await show(`?open=${id}`);
    await until(() => members().length === 3);
    expect(opener(1).getAttribute('aria-expanded')).toBe('true');
  });

  it('go through all their pages, and are where they were left after Back', async () => {
    await show();
    await click(opener(0));
    const urls = () => members().map(([url]) => url);
    await until(() => members().length === 25);
    expect([urls(), screen().includes('1–25 of 30')]).toEqual([SAME_TITLE.slice(0, 25), true]);
    await click(control('Next', $('#groups')!)!);
    await until(() => members().length === 5);
    expect(urls()).toEqual(SAME_TITLE.slice(25));
    await click([...document.querySelectorAll<HTMLElement>('#groups table a')][0]!);
    await until(() => $('.page-panel'));
    await back();
    await until(() => members().length === 5);
    expect(urls()).toEqual(SAME_TITLE.slice(25));
  });

  it('are saved with every page, as they are narrowed on the screen', async () => {
    const column = (file: string, name: string) => csvColumn(file, name);
    for (const [, save] of surfaces(db)) {
      await show();
      const file = await save(EXPORT);
      expect(file.replace('\uFEFF', '').split('\r\n')[0]).toBe('Group,Kind,Shared text,Pages in group,State,Canonical of the group,URL,Status,Indexability,Canonical,Inlinks,URLs redirecting here,Similarity');
      expect(column(file, 'URL')).toHaveLength(30 + 3 + 3 + 2 + 2 + 2 + 2 + 2 + 3);
      expect(column(file, 'URL').slice(0, 30)).toEqual(SAME_TITLE);
      const row = (url: string, kind: string) => ['Kind', 'Shared text', 'Pages in group', 'State', 'Canonical of the group', 'Status', 'Indexability', 'Canonical', 'Inlinks', 'URLs redirecting here', 'Similarity'].map((name) => column(file, name)[column(file, 'URL').findIndex((one, i) => one === url && column(file, 'Kind')[i] === kind)]);
      expect(row(TWIN[1]!, 'Same content')).toEqual(['Same content', '', '3', 'Two or more of its pages can be indexed', '', '200', 'indexable', TWIN[1], '3', '2', '']);
      expect(row(to('settled/b'), 'Same meta description')).toEqual(['Same meta description', 'One and the same', '2', 'Every page names the same canonical', to('settled/a'), '200', 'canonicalised', to('settled/a'), '0', '0', '']);
      expect(row(NEAR[2]!, 'Similar content').at(-1)).toBe('0.856');
      for (const [narrowed, expected] of [
        ['?kind=h1', ['unsure/a', 'unsure/b', 'quiet/a', 'quiet/b', 'quiet/c'].map(to)], ['?state=canonicalised', ['settled/a', 'settled/b'].map(to)], ['?q=near', NEAR],
        [`?url=${TWIN[2]}`, TWIN], ['?kind=content&state=open&q=same', SAME_NEAR],
      ] as const) {
        await show(narrowed);
        expect(column(await save(EXPORT), 'URL'), narrowed).toEqual(expected);
      }
    }
  });

  it('are saved for each spreadsheet, under a name that says what it is', () => inEveryFormat(`/audits/${DUPLICATES}/duplicates`, EXPORT, 'duplicates', DUPLICATES, 'groups'));

  it('say what could not be read, or told, and read it again on request', async () => {
    failing.path = /duplicates/;
    await show();
    expect(text('#screen [role=alert]')).toMatch(/^The groups could not be read: database is locked/);
    failing.path = null;
    await click($('#screen [role=alert] button')!);
    await until(() => groups().length === 9);
    failing.path = /duplicates\?.*group=/;
    await click(opener(1));
    await until(() => text('#groups [role=alert]') === 'Its pages could not be read: database is locked Try again');
    failing.path = null;
    await click(control('Try again')!);
    await until(() => members().length === 3);
    // Each kind the audit cannot tell says why; the numbers beside the others stay
    await open(`/audits/${T4}/duplicates`);
    await read('groups');
    expect(counts(KIND)[2]).toBe('Similar content –');
    expect(screen()).toContain('Similar content: Not stored for this audit: it did not run content-duplicate-near.');
    await open(`/audits/${ALONE}/duplicates`);
    await read('groups');
    expect(screen()).toContain('This audit read one page; duplicates need a crawl.');
    expect($('#groups')).toBeNull();
  });

  it('are named on the panel of each page in one, and open from there', async () => {
    await open(`/audits/${DUPLICATES}/pages?page=${encodeURIComponent(TWIN[2]!)}`);
    const row = () => $('#page-duplicates summary');
    // The closed row says it too
    await until(() => row()?.textContent?.includes('Same content as 2 other pages'));
    await click(row()!);
    const named = await until(() => [...document.querySelectorAll<HTMLElement>('.page-panel a')].find((one) => one.textContent === 'Same content as 2 other pages'));
    expect(path(named)).toMatch(new RegExp(`^/audits/${DUPLICATES}/duplicates\\?url=${TWIN[2]}&open=content-`));
    await click(named);
    await until(() => members().length === 3);
    await open(`/audits/${DUPLICATES}/pages?page=${encodeURIComponent(to('settled/a'))}`);
    await until(() => row()?.textContent?.includes('Same meta description as 1 other page'));
    await click(row()!);
    await until(() => control('Same meta description as 1 other page'));
    expect($('.page-panel')!.textContent).toContain('One and the same');
  });
});

describe('the files of the pages', () => {
  const EXPORT = 'Export CSV of these files';
  const [KIND, CHECK, SCOPE] = ['Kind of file', 'What came of them', 'Where they are'];
  const show = async (more = '', auditId = USED) => {
    await open(`/audits/${auditId}/files${more}`);
    await read('files');
  };
  const choices = (name: string) => [...label(name).querySelectorAll('option')];
  const counts = (name: string) => choices(name).map((one) => one.textContent);
  const files = () => table('files').filter((row) => row.length === 6).map((row) => row.slice(0, 5));
  const opener = (nth: number) => document.querySelectorAll<HTMLElement>('#files [aria-expanded]')[nth]!;
  const pages = () => [...document.querySelectorAll('#files table tbody tr')].map(cellsOf);

  const ALL = [
    ['https://files.test/app.js↗', 'Script', 'Works 200', '293 KB87.9 KB sent', '4'],
    ['https://files.test/site.css↗redirects (301) to https://files.test/site.v2.css', 'Stylesheet', 'Works 200', '19.5 KB', '3'],
    ['https://cdn.other.test/lib.js↗', 'Script', 'Asked, no answer 403Answers bots with a 403', '–', '2'],
    ['https://files.test/gone.png↗', 'Image · PNGa video poster', 'Broken 404', '–', '2'],
    ['https://files.test/çanta.svg↗', 'Image · SVG', 'Works 200', '700 Bas sent', '1'],
    ['https://files.test/big.jpg↗', 'Image · JPEG', 'Works 200', '2 MB', '1'],
    ['https://files.test/private/hidden.js↗', 'Script', 'Not askednot asked: robots.txt disallows it', '–', '1'],
  ];

  it('are listed with what each answers, its size and how many pages use it', async () => {
    await show();
    expect([text('#screen h1'), files()]).toEqual(['All files', ALL]);
    expect(counts(KIND)).toEqual(['Every kind 7', 'Images 3', 'Scripts 3', 'Stylesheets 1']);
    expect(counts(CHECK)).toEqual(['Any answer 7', 'Works 4', 'Broken 1', 'Redirects 1', 'Asked, no answer 1', 'Not asked 1']);
    expect(counts(SCOPE)).toEqual(['Any site 7', 'This site 6', 'Other sites 1']);
    expect(screen()).toContain('No browser loaded these pages.');
  });

  it('are narrowed by each control, and a count is how many files its press lists', async () => {
    for (const name of [KIND, CHECK, SCOPE]) {
      await show();
      for (const words of counts(name)) {
        const many = Number(/ (\d+)$/.exec(words!)![1]);
        await choose(label(name) as HTMLSelectElement, choices(name).find((one) => one.textContent === words)!.value);
        await until(() => files().length === many);
      }
    }
    await show('?kind=script&check=broken');
    expect([files(), screen().includes('No file matches.')]).toEqual([[], true]);
    await click(control('Show every file')!);
    await until(() => files().length === 7);
    expect(here()).toBe('');
  });

  it('are drawn by what came of them; a part lists as many as it says, and Back takes it off', async () => {
    const parts = () => [...document.querySelectorAll<HTMLElement>('.list-bar .chart-key-part')];
    await show('?scope=own&bytes=1-&open=x');
    expect(parts().map((one) => one.textContent!.replace(/\s+/g, ' ').trim())).toEqual(['Works 4 67%', 'Not asked 1 17%', 'Fails: Broken 1 17%']);
    for (const at of [0, 1, 2]) {
      const many = Number(parts()[at]!.querySelector('.figure')!.textContent);
      await click(parts()[at]!);
      await until(() => files().length === many && here().includes('check='));
      expect([here().includes('scope=own'), here().includes('bytes')]).toEqual([true, false]);
      await back();
      await until(() => here().includes('bytes'));
    }
  });

  it('show the filters a number of a report came with, and each can be taken off', async () => {
    await show('?kind=image&bytes=1048576-&pages=1-1');
    expect(files()).toEqual([ALL[5]]);
    // The counts are of every file, so not beside a filter they do not know
    expect(counts(KIND)).toEqual(['Every kind', 'Images', 'Scripts', 'Stylesheets']);
    await click(control('Remove the filter: 1 MB or more')!);
    await until(() => here() === '?kind=image&pages=1-1' && files().length === 2);
    await click(control('Remove the filter: used on 1 page')!);
    await until(() => files().length === 3);
    expect(counts(KIND)[1]).toBe('Images 3');
  });

  it('are sorted by a press on a column, the largest first', async () => {
    await show();
    await click(headOf('files', 'Size'));
    await until(() => here() === '?sort=-bytes' && files()[0]![0]!.includes('big.jpg'));
    await click(headOf('files', 'Size'));
    await until(() => here() === '?sort=bytes' && files()[0]![0]!.includes('site.css'));
    await click(headOf('files', 'File'));
    await until(() => here() === '?sort=url' && files()[0]![0]!.includes('cdn.other.test'));
  });

  it('open to the pages that use them, which lead to the page', async () => {
    await show();
    await click(opener(3));
    await until(() => pages().length === 2);
    expect(pages()).toEqual([['https://files.test/', '200'], ['https://files.test/a', '200']]);
    expect(path(document.querySelectorAll('#files table a')[1])).toBe(`/audits/${USED}/pages?page=https://files.test/a`);
    // One file of a report's ranking stands open
    await show('?file=https%3A%2F%2Ffiles.test%2Fapp.js');
    await until(() => pages().length === 4);
    await click(opener(0));
    await until(() => files().length === 7);
  });

  it('are exported as they are narrowed, on both surfaces', async () => {
    for (const [, save] of surfaces(db)) {
      await show('?check=broken');
      expect(csvColumn(await save(EXPORT), 'URL')).toEqual(['https://files.test/gone.png']);
      await show();
      expect(csvColumn(await save(EXPORT), 'URL')).toHaveLength(7);
    }
  });

  it('say when they are not stored, and what could not be read', async () => {
    await show('', FOLDERS);
    expect(screen()).toContain('File list not stored for this audit');
    expect($('#files')).toBeNull();
    failing.path = /files/;
    await show();
    expect(text('#screen [role=alert]')).toMatch(/^The files could not be read: database is locked/);
    failing.path = null;
    await click(control('Try again')!);
    await until(() => files().length === 7);
  });
});
