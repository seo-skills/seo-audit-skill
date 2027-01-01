// @vitest-environment jsdom
/** The report in each state an audit can be in: what is not known is said or left out, and never drawn as a zero */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import '../src/rules/loader.js';
import { saveAuditToDatabase } from '../src/storage/save-audit.js';
import { makeAuditResult, tempDatabase } from '../src/storage/audits-db/test-fixtures.js';
import type { AuditResult } from '../src/types.js';
import type { ChangeKind } from '../src/storage/audits-db/crawl-diff-model.js';
import { httpApi } from './lib/http-api.js';
import { forgetEntries } from './lib/entry-store.js';
import { $, back, click, close, control, open, press, settle, text, until, useApp } from './test-app.js';
import { pageRecord, startOf, store } from './test-site.js';

const { db, cleanup } = tempDatabase();
afterAll(cleanup);
useApp(() => db);
beforeEach(() => {
  localStorage.clear();
  forgetEntries();
});
afterEach(close);

const at = (site: string, status: 'pass' | 'warn' | 'fail' | 'not-measured', ...paths: string[]) => paths.map((path) => ({ pageUrl: site + path, status }));
const pagesOf = (site: string, ...paths: string[]) => paths.map((path): [string] => [site + path]);

/** An audit with a part of its result that no fixture has */
function saveWith(site: string, paths: string[], more: Partial<AuditResult>, status: 'pass' | 'fail' = 'fail'): string {
  const rules = { core: { 'core-title-present': at(site, status, ...paths), 'core-h1-present': at(site, 'pass', ...paths) } };
  return saveAuditToDatabase({ ...makeAuditResult(site, rules), ...more }, { db, pages: paths.map((path, i) => pageRecord(i, site + path)) }).auditId;
}

const SHOP = 'https://shop.test/';
let first: string;
let second: string;
beforeAll(() => {
  first = store(db, {
    site: SHOP, day: 3, pages: pagesOf(SHOP, '', 'a', 'b'),
    rules: { core: { 'core-title-present': [...at(SHOP, 'fail', '', 'a'), ...at(SHOP, 'pass', 'b')], 'core-h1-present': at(SHOP, 'pass', '', 'a', 'b') } },
  });
  second = store(db, {
    site: SHOP, day: 9, pages: pagesOf(SHOP, '', 'a', 'b', 'c'), advisory: ['core-robots-meta'],
    rules: {
      core: {
        'core-title-present': [...at(SHOP, 'fail', ''), ...at(SHOP, 'pass', 'a', 'b', 'c')],
        'core-h1-present': [...at(SHOP, 'pass', '', 'a', 'c'), ...at(SHOP, 'warn', 'b')],
        'core-robots-meta': at(SHOP, 'warn', '', 'a', 'b', 'c'),
      },
      perf: { 'perf-dom-size': at(SHOP, 'pass', '', 'a', 'b', 'c'), 'cwv-lcp': at(SHOP, 'not-measured', '', 'a', 'b', 'c') },
    },
  });
});

const report = async (address: string) => {
  await open(address);
  await until(() => $('#fix-queue'));
  await settle();
};
const row = (id: string) => $<HTMLDetailsElement>(`details#${id}`);
const score = () => text('[aria-label="Score"]')!;

describe('the head', () => {
  it('says the site once, in the menu, and names the screen', async () => {
    await report(`/audits/${second}`);
    expect(text('h1')).toBe('Report');
    expect(document.title).toContain('shop.test');
    expect(control('Compare with previous')).toBeUndefined();
    expect([...document.querySelectorAll('#main .btn-primary')].map((one) => one.textContent)).toEqual(['Run again…']);
  });

  it('counts the pages that changed as Compare lists them', async () => {
    await report(`/audits/${second}`);
    const links = await until(() => {
      const found = [...document.querySelectorAll<HTMLAnchorElement>('[aria-label="Score"] a[href*="kind="]')];
      return found.length > 0 ? found : null;
    });
    const said = Object.fromEntries(links.map((link) => [new URL(link.href).searchParams.get('kind')!, Number(link.querySelector('.figure')!.textContent!.replace(/\D/g, ''))]));
    expect(said).toEqual({ 'issues-resolved': 1, 'issues-appeared': 1, new: 1 });
    for (const [kind, n] of Object.entries(said)) {
      const list = await httpApi.comparePages(second, first, { kinds: [kind as ChangeKind] });
      expect([kind, list!.pages.length]).toEqual([kind, n]);
    }
  });

  it('draws the course of the score from two audits on, and says of the first that it is the first', async () => {
    await report(`/audits/${second}`);
    expect(score()).toContain('Score, last 2 crawls');
    await report(`/audits/${first}`);
    expect(score()).toContain('First crawl of this site');
    expect(score()).not.toMatch(/Score, last|Since/);
  });
});

it('is held against the last crawl that read as much, and says which one its lines leave out', async () => {
  const site = 'https://cut.test/';
  const paths = ['', ...'abcdefghijk'];
  const crawl = (day: number, n: number, failing: number) =>
    store(db, { site, day, pages: pagesOf(site, ...paths.slice(0, n)), rules: { core: { 'core-title-present': [...at(site, 'fail', ...paths.slice(0, failing)), ...at(site, 'pass', ...paths.slice(failing, n))] } },
      run: { crawl: true, maxPages: 100, concurrency: 1, measureCwv: false, mobile: false, simulateInteraction: false, categories: [], timeout: 1000, scoringVersion: 11 } });
  const [whole, cut, last] = [crawl(3, 12, 6), crawl(5, 1, 1), crawl(9, 12, 4)];
  // As the reader's own settings write it
  const day = (of: number) => new Date(startOf(of)).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  await report(`/audits/${last}`);
  expect(score()).toContain('Score, last 2 crawls');
  expect(score()).toContain(`Without ${day(5)} (1 page): read too little of the site`);
  expect(score()).toContain(`Since ${day(3)}`);
  expect($(`[aria-label="Score"] a[href$="${cut}"]`)).toBeNull();
  // The line of the check goes past it too
  expect($('.trend-link svg')!.getAttribute('aria-label')).toBe('Pages, audit by audit: 6, 1 (read far less of the site), 4');
  expect($('.trend-link polyline')!.getAttribute('points')!.split(' ')).toHaveLength(2);
  await open(`/audits/${last}/issues/core-title-present`);
  const columns = await until(() => $('[aria-label="Pages with it, by crawl"]'));
  expect(columns.querySelectorAll('li')).toHaveLength(2);
  expect(columns.innerHTML).toContain(whole);
  // Two fewer than the whole crawl, not three more than the cut one
  expect($('.issue-figures')!.textContent).toContain('▼2');
  expect(text('#main')).toContain(`Without ${day(5)} (1 page)`);
  // And the large chart of its history, whose table has the crawl all the same
  await open(`/audits/${last}/history?check=core-title-present`);
  const chart = await until(() => $('[aria-label="Chart"]'));
  expect(chart.querySelectorAll('[data-series=fail] .chart-columns > li')).toHaveLength(2);
  expect(chart.querySelector(`a[href$="${cut}"]`)).toBeNull();
  expect(chart.textContent).toContain(`Without ${day(5)} (1 page): read too little of the site.`);
  expect(document.querySelectorAll('.table-sticky tbody tr')).toHaveLength(3);
  // One before anything was passed over leaves nothing out
  await open(`/audits/${whole}/history?check=core-title-present`);
  expect((await until(() => $('[aria-label="Chart"]'))).textContent).not.toContain('Without');
});

describe('the closed rows', () => {
  it('open for their own address', async () => {
    for (const id of ['gaps', 'advisory', 'all-checks', 'numbers']) {
      forgetEntries();
      await report(`/audits/${second}#${id}`);
      expect([id, row(id)!.open]).toEqual([id, true]);
      expect([...document.querySelectorAll<HTMLDetailsElement>('details.chart-closed[open]')].map((one) => one.id)).toEqual([id]);
    }
  });

  it('open at a check, whatever the address hid', async () => {
    await report(`/audits/${second}?checks=pass&find=nothing#rule-core-title-present`);
    expect(row('all-checks')!.open).toBe(true);
    expect($('#rule-core-title-present')).not.toBeNull();
    expect(window.location.search).toBe('');
  });

  it('give their answer while closed, in the numbers of what they open', async () => {
    await report(`/audits/${second}`);
    expect(row('gaps')!.open).toBe(false);
    expect(row('gaps')!.querySelector('summary')!.textContent).toMatch(/1 check counts for nothing/);
    expect(row('advisory')!.querySelector('summary')!.textContent).toContain('1 check is reported and not scored');
    await click(row('advisory')!.querySelector('summary')!);
    await until(() => row('advisory')!.querySelector('li'));
    expect(row('advisory')!.querySelectorAll('li')).toHaveLength(1);
    expect(row('all-checks')!.querySelector('summary')!.textContent).toContain('5 checks');
  });
});

describe('the queue', () => {
  it('opens a row to how and where, and is as it was after its issue', async () => {
    await report(`/audits/${second}`);
    await click($('#fix-core-title-present')!);
    const way = await until(() => control('Open the issue and its page'));
    expect(window.location.search).toBe('?open=core-title-present');
    await click(way);
    await until(() => text('h1') && text('h1') !== 'Report');
    await back();
    await until(() => $('#fix-core-title-present'));
    expect([window.location.search, $('#fix-core-title-present')!.getAttribute('aria-expanded')]).toEqual(['?open=core-title-present', 'true']);
  });

  it('is one press away from the points list, which is one stop walked by the arrows', async () => {
    const site = 'https://two.test/';
    const id = store(db, { site, day: 3, pages: pagesOf(site, '', 'a'), rules: { core: { 'core-title-present': at(site, 'fail', '', 'a') }, perf: { 'perf-dom-size': at(site, 'warn', '', 'a') } } });
    await report(`/audits/${id}`);
    const list = [...document.querySelectorAll<HTMLElement>('.points-rows [data-rove]')];
    expect(list).toHaveLength(2);
    expect(list.map((one) => one.tabIndex)).toEqual([0, -1]);
    list[0]!.focus();
    await press('ArrowRight');
    expect(document.activeElement).toBe(list[1]);
    expect(list.map((one) => one.tabIndex)).toEqual([-1, 0]);
    await click(list[0]!);
    expect(window.location.search).toBe('?category=core');
    expect(text('#main')).toContain('Showing Core only.');
  });
});

describe('an audit', () => {
  it('held by a cap says what lifts it, in place of the next grade', async () => {
    const id = saveWith('https://capped.test/', ['', 'a'], { overallScore: 40, scoreCap: { uncappedScore: 71, caps: [{ id: 'noindex', ceiling: 40, reason: 'The start page has a noindex.' }] } });
    await report(`/audits/${id}`);
    expect(score()).toContain('Capped at 40 · 71 without it');
    expect(score()).toContain('The start page has a noindex.');
    expect(score()).not.toMatch(/points? (left )?to |get you there|gets you there|Top grade/);
    expect(text('#main')).toContain('Points count once the cap is lifted');
    expect(row('numbers')!.querySelector('summary')!.textContent).toContain('Held at 40 by a cap');
  });

  it('with nothing to fix has no table and no cut, and says so', async () => {
    const id = saveWith('https://clean.test/', ['', 'a'], { overallScore: 100 }, 'pass');
    await report(`/audits/${id}`);
    expect(text('#main')).toContain('no fixes');
    expect($('.queue')).toBeNull();
    expect(text('#main')).not.toContain('is not drawn');
  });

  it('of one page has no page counts and no crawl', async () => {
    const id = saveWith('https://single.test/', [''], {});
    await report(`/audits/${id}`);
    expect(score()).toContain('First one-page audit of this site');
    expect([...document.querySelectorAll('.queue th')].map((one) => one.textContent)).toEqual(['#', 'Fix', 'Points', '']);
    expect(text('#main')).not.toContain('Open the overview');
    await click($('#fix-core-title-present')!);
    expect(control('Open the issue')).toBeDefined();
  });

  it('that was interrupted names what did not run', async () => {
    const site = 'https://stopped.test/';
    store(db, { site, day: 2, pages: pagesOf(site, '', 'a'), rules: { core: { 'core-title-present': at(site, 'fail', '', 'a') } } });
    // What did not run is what was asked for and has no result
    const run = { crawl: true, maxPages: 9, concurrency: 1, measureCwv: false, mobile: false, simulateInteraction: false, categories: [], timeout: 1000, scoringVersion: 11, enableRules: ['core-title-present', 'links-orphan-pages'] };
    const id = store(db, { site, day: 4, pages: pagesOf(site, '', 'a'), rules: { core: { 'core-title-present': at(site, 'fail', '', 'a') } }, run, status: 'interrupted' });
    await report(`/audits/${id}`);
    expect(score()).toContain('Interrupted');
    const way = document.querySelector<HTMLAnchorElement>('[aria-label="Score"] a[href$="#did-not-run"]')!;
    await click(way);
    expect(row('did-not-run')!.open).toBe(true);
    expect(row('did-not-run')!.querySelectorAll('li')).toHaveLength(1);
  });

  it('of an old engine leaves out what it did not keep', async () => {
    const site = 'https://old.test/';
    const id = store(db, { site, day: 2, pages: pagesOf(site, '', 'a'), rules: { core: { 'core-title-present': at(site, 'fail', '', 'a') } }, engine: '5.0.0' });
    db.getDb().prepare('UPDATE audits SET links_state = NULL WHERE audit_id = ?').run(id);
    await report(`/audits/${id}`);
    expect(text('header')).not.toBeNull();
    expect(text('#main')).toContain('engine 5.0.0');
    expect($('#main [role=alert]')).toBeNull();
  });
});
