// @vitest-environment jsdom
/** Every link of an audit as a reader uses it: each number against the list it opens, and each filter against its address */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { listAllLinks } from '../src/dashboard/links.js';
import { tempDatabase } from '../src/storage/audits-db/test-fixtures.js';
import { linksHref } from './lib/site-view-links.js';
import { forgetEntries } from './lib/entry-store.js';
import { $, back, choose, click, close, control, csvColumn, failing, open, page, settle, text, type, until, useApp, inMenu } from './test-app.js';
import { surfaces } from './test-desktop.js';
import { linkTarget, pageLink, store } from './test-site.js';

vi.mock('electron', async () => (await import('./test-desktop.js')).electron);

const SITE = 'https://shop.test/';
const { db, cleanup } = tempDatabase();
afterAll(cleanup);
useApp(() => db);

const [A, B, GONE, OUT] = [`${SITE}a`, `${SITE}b`, `${SITE}gone`, 'https://partner.example.com/'];
const rules = { core: { 'core-title-present': [{ pageUrl: SITE, status: 'fail' as const }, { pageUrl: A, status: 'pass' as const }] } };
let id: string;
let older: string;
beforeAll(() => {
  id = store(db, {
    site: SITE, day: 9, rules, pages: [[SITE], [A], [B]],
    links: {
      [SITE]: [pageLink(SITE, 'Home', { navigation: true }), pageLink(A, 'Alpha'), pageLink(A, 'Alpha', { nofollow: true }), pageLink(GONE, 'Gone'), pageLink(OUT, 'Partner', { internal: false }), pageLink(B, '', { type: 'image' })],
      // Enough of them for a second slice
      [A]: [pageLink(SITE, 'Home', { navigation: true }), pageLink(GONE, 'Not here'), ...Array.from({ length: 110 }, (_, i) => pageLink(`${SITE}far/${i}`, `Far ${i}`))],
      [B]: [pageLink(SITE, 'Home', { navigation: true }), pageLink(A, 'canonical', { type: 'canonical', anchor: '' })],
    },
    targets: [linkTarget(SITE), linkTarget(A), linkTarget(B, { redirectsTo: A }), linkTarget(GONE, { check: 'broken', status: 404, reason: 'HTTP 404' }), linkTarget(OUT, { internal: false, check: 'unverified', status: 403 })],
  });
  older = store(db, { site: 'https://older.test/', day: 9, rules, pages: [['https://older.test/']] });
  db.getDb().prepare('UPDATE audits SET links_state = NULL WHERE audit_id = ?').run(older);
});
beforeEach(() => {
  localStorage.clear();
  forgetEntries();
  page.narrow = false;
});
afterEach(close);

const here = () => Object.fromEntries(new URLSearchParams(window.location.search));
const rows = () => [...document.querySelectorAll('#all-links tbody tr')];
/** The number on a tab or in the sentence over the list */
const show = async (query: Parameters<typeof linksHref>[1] = {}) => {
  await open(linksHref(id, query));
  await until(() => $('#all-links') ?? control('Clear filters'));
};
const select = (label: string) => $<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
const filters = async () => {
  await click([...document.querySelectorAll<HTMLElement>('.list-tools > .relative > button')].find((one) => one.textContent!.startsWith('Filters'))!);
  return until(() => $('[role=dialog]'));
};
const ready = () => until(() => $('[aria-busy=false]#all-links') ?? null);

describe('the links of an audit', () => {
  it('are reached from the audit, and counted as they are listed', async () => {
    await open(`/audits/${id}/pages`);
    await click(await until(() => inMenu('All links')));
    await until(() => $('#all-links'));
    expect(text('#screen')).toContain('The audit has 118 links on 3 pages to 115 URLs: 117 to this site, 1 to others. 1 is nofollow. Not counted: 1 link of a page to itself and 1 canonical.');
    expect(rows()).toHaveLength(100);
    expect(text('#screen')).toContain('1–100 of 118');
    await click(control('Next')!);
    await until(() => rows().length === 18);
    expect(here()).toEqual({ from: '100' });
  });

  it('are as many for each check as its choice says', async () => {
    await show({ scope: 'internal' });
    for (const [label, check, n] of [['Broken 2', 'broken', 2], ['Redirects 1', 'redirect', 1]] as const) {
      expect([...select('What came of the check').options].map((one) => one.textContent)).toContain(label);
      await choose(select('What came of the check'), check);
      await until(() => rows().length === n);
      expect(here()).toEqual({ scope: 'internal', check });
    }
  });

  it.each([['links', {}], ['links', { scope: 'internal', placement: 'navigation' }], ['targets', { list: 'targets' }]])('are as many as the bar says, under the filters there are, and Back undoes it: %s %o', async (list, address) => {
    await show(address);
    const parts = () => [...document.querySelectorAll<HTMLElement>('.list-bar .chart-key > li')].map((one) => [one.dataset.part!, Number(one.querySelector('.font-medium')!.textContent)] as const);
    const found = parts();
    // Every row is in one part
    expect(found.reduce((sum, [, n]) => sum + n, 0)).toBe(listAllLinks(db, id, address as never)!.total);
    for (const [check, n] of found) {
      await click($(`.list-bar [data-part="${check}"] a`)!);
      await until(() => here()['check'] === check && $('[aria-busy=false]#all-links'));
      expect([here(), listAllLinks(db, id, here() as never)!.total, rows().length]).toEqual([{ ...address, check }, n, Math.min(n, 100)]);
      expect(text('#screen')).toContain(`${n} ${list === 'links' ? 'link' : 'linked URL'}${n === 1 ? ' ' : 's '}`);
      await back();
      await until(() => !here()['check'] && $('[aria-busy=false]#all-links'));
      expect([here(), parts()]).toEqual([address, found]);
    }
  });

  it('have no bar as texts: the links of one text can be both broken and not', async () => {
    await show({ list: 'anchors' });
    expect([$('.list-bar .chart-key'), control('Anchor texts')!.getAttribute('aria-pressed')]).toEqual([null, 'true']);
  });

  it.each([
    ['Where it leads', 'external', { scope: 'external' }, 1],
    ['Rel', 'nofollow', { rel: 'nofollow' }, 1],
    ['Kind of link', 'canonical', { type: 'canonical' }, 1],
    ['Place on the page', 'navigation', { placement: 'navigation' }, 2],
    ['Status of the linked URL', '4xx', { status: '4xx' }, 3],
  ])('are filtered by "%s", in the address too, and back to all of them', async (label, value, address, n) => {
    await show();
    await filters();
    await choose(select(label), value);
    await until(() => rows().length === n);
    expect(here()).toEqual(address);
    expect(listAllLinks(db, id, address as never)!.total).toBe(n);
    await click(control('Clear filters')!);
    await until(() => rows().length === 100);
    expect(here()).toEqual({});
  });

  it('are found by their text or either address, and with those of a page to itself', async () => {
    await show();
    await type($<HTMLInputElement>('input[type=search]')!, 'partner');
    await until(() => rows().length === 1);
    expect(here()).toEqual({ search: 'partner' });
    await show({ placement: 'navigation' });
    await click((await filters()).querySelector<HTMLElement>('input[type=checkbox]')!);
    await until(() => rows().length === 3);
    expect(here()).toEqual({ placement: 'navigation', self: '1' });
  });

  it('without a text are the ones the address asks for, and no others', async () => {
    await show({ scope: 'internal', withoutAnchor: '1' });
    expect(rows()).toHaveLength(1);
    expect(listAllLinks(db, id, { scope: 'internal', withoutAnchor: true })!.total).toBe(1);
    expect(text('#screen')).toContain('Without a text');
    // Links with a text and links without one: the text wins, as nothing has both
    await show({ anchor: 'Alpha', withoutAnchor: '1' });
    expect(rows()).toHaveLength(2);
  });

  it('take a mistyped address for the list without it', async () => {
    await show({ list: 'nope', check: 'dead', status: 'x', sort: 'size', scope: 'external' });
    expect(rows()).toHaveLength(1);
  });

  it('say what is wrong when they cannot be read, or were never stored', async () => {
    failing.path = /links\/all/;
    await open(linksHref(id));
    await until(() => control('Try again'));
    expect(text('#screen')).toContain('The links could not be read: database is locked');
    failing.path = null;
    await click(control('Try again')!);
    await until(() => $('#all-links'));
    await open(linksHref(older));
    await until(() => text('#screen')!.includes('stored by an earlier build'));
    expect($('#all-links')).toBeNull();
    expect(text('#screen')).not.toMatch(/\b0 links/);
  });
});

describe('the linked URLs and the anchor texts', () => {
  it('open the links they count', async () => {
    for (const [query, named, address] of [
      [{ list: 'targets', search: 'gone' }, '2 links to it', { target: GONE }],
      [{ list: 'targets', search: `${SITE}a` }, '1 nofollow link to it', { target: A, rel: 'nofollow' }],
      [{ list: 'targets', search: 'gone', placement: 'content' }, '2 texts of its links', { list: 'anchors', target: GONE, placement: 'content' }],
      [{ list: 'anchors', search: 'alpha' }, '2 links', { anchor: 'Alpha' }],
      [{ list: 'anchors', search: 'alpha', rel: 'followed' }, '1 URL they lead to', { list: 'targets', anchor: 'Alpha', rel: 'followed' }],
      [{ list: 'anchors', check: 'redirect' }, '1 link', { withoutAnchor: '1', check: 'redirect' }],
    ] as const) {
      await show(query);
      const number = await until(() => $(`#all-links a[aria-label="${named}"]`), named);
      const n = Number(number.textContent);
      await click(number);
      await until(() => JSON.stringify(Object.entries(here()).sort()) === JSON.stringify(Object.entries(address).sort()) && rows().length === n, `${named}: ${n} rows`);
    }
  });

  it('are listed under the same filters, each in its own order', async () => {
    await show({ scope: 'external', sort: 'status' });
    await click(control('Linked URLs')!);
    await until(() => text('#all-links thead')!.startsWith('Linked URL'));
    expect(here()).toEqual({ scope: 'external', list: 'targets' });
    expect(rows()).toHaveLength(1);
    await click(control('Anchor texts')!);
    await until(() => text('#all-links thead')!.startsWith('Anchor text'));
    expect(rows().map((row) => row.firstElementChild!.textContent)).toEqual(['Partner']);
    // Words go from A, a number from the largest, and a third press leaves the list's own order
    for (const sort of ['anchor', '-anchor', undefined]) {
      await click(control('Anchor text', $('#all-links')!) ?? $('#all-links th button')!);
      await until(() => here()['sort'] === sort);
    }
  });

  it('drop the one URL or text they were opened for', async () => {
    await show({ target: GONE, anchor: 'Gone' });
    expect(rows()).toHaveLength(1);
    await click(control('Remove the filter: Text is “Gone”')!);
    await until(() => rows().length === 2);
    expect(here()).toEqual({ target: GONE });
  });
});

describe('a page of a link', () => {
  it('opens beside the list, which keeps its filters, from either end', async () => {
    await show({ check: 'broken' });
    const link = rows()[1]!.querySelector('a')!;
    await click(link);
    await until(() => $('.panel-content'));
    expect(here()).toEqual({ check: 'broken', page: A });
    await back();
    await until(() => !$('.panel-content'));
    expect(here()).toEqual({ check: 'broken' });
    expect(document.activeElement).toBe(link);
    // Its first fix opens at that check, and the list is still of broken links
    await click(rows()[0]!.querySelector('a')!);
    await click(await until(() => $('.panel-content a[href*="section=issues"][href*="at="]')));
    await settle();
    expect(here()).toEqual({ check: 'broken', page: SITE, section: 'issues', at: 'core-title-present' });
    expect(rows()).toHaveLength(2);
    // The other end, when the audit has it
    await show({ target: A, rel: 'followed' });
    await click(rows()[0]!.querySelectorAll('td')[1]!.querySelector('a')!);
    await until(() => here()['page'] === A);
    // A page that is gone was never read
    await show({ check: 'broken' });
    expect([...rows()[0]!.querySelectorAll('td')[1]!.querySelectorAll('a')].every((one) => !one.getAttribute('href')!.includes('page='))).toBe(true);
  });
});

describe('the file', () => {
  it('has every row the list is narrowed to, in the browser and in the desktop app', async () => {
    for (const [, save] of surfaces(db)) {
      await show({ scope: 'internal', sort: '-url' });
      const all = csvColumn(await save('Export CSV of these links'), 'Target URL');
      expect(all).toHaveLength(117);
      expect(all[0]).toBe(listAllLinks(db, id, { scope: 'internal', sort: '-url' })!.rows.map((row) => 'target' in row && row.target.url)[0]);
      await show({ list: 'anchors', check: 'broken' });
      await ready();
      expect(csvColumn(await save('Export CSV of these anchor texts'), 'Anchor text')).toEqual(['Gone', 'Not here']);
    }
  });
});
