// @vitest-environment jsdom
/** The screen of one issue: each of its numbers is the length of the list it opens */
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { BarsOrList } from './components/BarsOrList.js';
import { listAllLinks } from '../src/dashboard/links.js';
import { tempDatabase } from '../src/storage/audits-db/test-fixtures.js';
import { forgetEntries } from './lib/entry-store.js';
import { $, click, close, control, exported, csvColumn, open, settle, text, type, until, useApp } from './test-app.js';
import { linkTarget, pageLink, store } from './test-site.js';

const { db, cleanup } = tempDatabase();
afterAll(cleanup);
useApp(() => db);
beforeEach(() => {
  localStorage.clear();
  forgetEntries();
});
afterEach(close);

const SITE = 'https://shop.test/';
const paths = ['', 'contact', ...Array.from({ length: 58 }, (_, i) => `blog/post-${i}`)];
const urls = paths.map((path) => SITE + path);
const of = (count: number, status: 'fail' | 'warn' | 'not-measured') => urls.map((pageUrl, i) => ({ pageUrl, status: i < count ? status : ('pass' as const), message: `Seen on ${pageUrl}` }));
const [gone, lost] = [`${SITE}gone`, `${SITE}lost`];
let before: string;
let id: string;
let single: string;
let unlinked: string;
beforeAll(() => {
  const pages = urls.map((url): [string] => [url]);
  before = store(db, { site: SITE, day: 3, pages, rules: { core: { 'core-title-present': of(40, 'fail'), 'core-title-unique': of(2, 'fail') } } });
  id = store(db, {
    site: SITE, day: 9, pages, advisory: ['core-robots-meta'], weights: { 'core-title-present': 5 },
    rules: {
      core: { 'core-title-present': of(55, 'fail'), 'core-h1-present': of(0, 'fail'), 'core-robots-meta': of(3, 'warn'), 'core-canonical-present': urls.map((pageUrl) => ({ pageUrl, status: 'not-measured' as const })) },
      links: { 'links-broken-internal': of(2, 'fail') },
    },
    links: { [urls[0]!]: [pageLink(gone, 'One'), pageLink(lost, 'Two')], [urls[1]!]: [pageLink(gone, 'Three'), pageLink(urls[2]!, 'Fine')] },
    targets: [linkTarget(gone, { check: 'broken', status: 404 }), linkTarget(lost, { check: 'broken', status: 404 }), linkTarget(urls[2]!)],
  });
  unlinked = store(db, { site: 'https://old.test/', day: 5, pages: [['https://old.test/'], ['https://old.test/a']], rules: { links: { 'links-broken-internal': ['', 'a'].map((path) => ({ pageUrl: `https://old.test/${path}`, status: 'fail' })) } } });
  db.getDb().prepare('UPDATE audits SET links_state = NULL WHERE audit_id = ?').run(unlinked);
  single = store(db, { site: 'https://single.test/', day: 5, pages: [['https://single.test/']], rules: { core: { 'core-title-present': [{ pageUrl: 'https://single.test/', status: 'fail' }] } } });
});

const issue = async (audit: string, ruleId: string) => {
  await open(`/audits/${audit}/issues/${ruleId}`);
  await until(() => text('h1'));
  await until(() => !$('#main')!.textContent!.includes('Reading the pages'));
  await settle();
};
const figure = (name: string) => [...document.querySelectorAll('.issue-figures > div')].find((one) => one.querySelector('dt')!.textContent === name)?.querySelector('dd');
const number = (name: string) => Number.parseInt(figure(name)!.firstChild!.textContent!.replace(/,/g, ''), 10);
const rows = () => [...document.querySelectorAll('.issue-pages tbody tr')];

it('has as many rows as it counts pages, over its parts and in its file', async () => {
  await issue(id, 'core-title-present');
  expect(number('Pages with it')).toBe(55);
  const seen = rows().length;
  expect(seen).toBe(50);
  await click(await until(() => control('Next') ?? control('Next page')));
  await until(() => rows().length !== seen);
  expect(seen + rows().length).toBe(55);
  const file = await exported('Export CSV of the pages with this issue');
  expect(csvColumn(file, 'URL')).toHaveLength(55);
});

it('finds a page, and keeps the whole number beside what was found', async () => {
  await issue(id, 'core-title-present');
  await type($<HTMLInputElement>('#main input[type=search]')!, 'contact');
  await until(() => rows().length === 1);
  expect(text('#main')).toContain('1 of 55 pages');
  expect(rows()[0]!.textContent).toContain('/contact');
});

it('counts the pages of each folder, and those in none, to the whole', async () => {
  await issue(id, 'core-title-present');
  const chart = await until(() => $('[aria-label="Pages with it, by folder"]'));
  expect(chart.textContent).toMatch(/\/blog.*53/);
  expect(chart.textContent).toMatch(/in no folder.*2/);
});

it('says how many more pages have it than before, and leads to the same issue there', async () => {
  await issue(id, 'core-title-present');
  await until(() => figure('Pages with it')!.textContent!.includes('15'));
  const earlier = await until(() => $<HTMLAnchorElement>(`[aria-label="Pages with it, by crawl"] a[href*="${before}"]`));
  expect(earlier.getAttribute('href')).toBe(`/audits/${before}/issues/core-title-present`);
});

it('counts broken links and their addresses as the list of links does', async () => {
  await issue(id, 'links-broken-internal');
  await until(() => figure('Broken links'));
  const list = listAllLinks(db, id, { list: 'targets', scope: 'internal', check: 'broken' })!;
  expect([number('Addresses to repair'), number('Broken links')]).toEqual([list.total, 3]);
  expect(list.total).toBe(2);
  expect(document.querySelector('a[href*="list=targets"]')!.textContent).toBe('All 2 addresses in the list of links');
});

it('leads to the other views of the issue', async () => {
  await issue(before, 'core-title-unique');
  const ways = [...document.querySelectorAll('#main a')].map((one) => one.getAttribute('href')!);
  for (const to of ['#rule-core-title-unique', '/pages?', '/duplicates?kind=title', '/folders?check=core-title-unique', '/history?check=core-title-unique']) expect(ways.some((way) => way.includes(to)), to).toBe(true);
});

it('lists numbers that are all the same without bars, and draws the others', async () => {
  await issue(id, 'links-broken-internal');
  await until(() => figure('Broken links'));
  // Two links to one address and one to the other
  expect($('[aria-label="Links by the broken address they lead to"]')!.querySelectorAll('.chart-track')).toHaveLength(2);
  const even = await until(() => $('[aria-label="Pages with it, by folder"].even-rows'));
  expect(even.querySelector('.chart-track')).toBeNull();
  expect(even.textContent).toMatch(/2 pages.*100%/);
  const drawn = (...values: number[]) =>
    renderToStaticMarkup(createElement(BarsOrList, { label: 'Links', kind: 'ranking', unit: ['link', 'links'], parts: values.map((value, i) => ({ id: `${i}`, label: `Row ${i}`, value, tone: 'fail' as const, to: null })) }));
  expect(drawn(1, 1, 1)).not.toContain('chart-track');
  expect(drawn(1, 1, 1).match(/<li/g)).toHaveLength(3);
  expect(drawn(2, 1, 1).match(/chart-track/g)).toHaveLength(3);
});

it('says where the first broken link of a page leads, its text, and how many more there are', async () => {
  await issue(id, 'links-broken-internal');
  await until(() => $('.issue-pages th[data-cell=leads]'));
  const cells = rows().map((row) => ['leads', 'anchor'].map((cell) => row.querySelector(`[data-cell=${cell}]`)!.textContent!.replace(/\s+/g, ' ').trim()));
  expect(cells).toEqual([['/gone404 · 1 more', 'One'], ['/gone404', 'Three']]);
  expect(rows()[0]!.querySelector('[data-cell=leads] a')!.getAttribute('href')).toBe(`/audits/${id}/links?target=${encodeURIComponent(gone)}`);
});

it('has no columns of links for another check, or where the audit kept no links', async () => {
  await issue(id, 'core-robots-meta');
  expect($('.issue-pages [data-cell=leads]')).toBeNull();
  await issue(unlinked, 'links-broken-internal');
  expect(rows()).toHaveLength(2);
  expect($('.issue-pages [data-cell=leads]')).toBeNull();
  expect(figure('Broken links')).toBeUndefined();
});

it('leads to the next issue of the queue, and stops at its ends', async () => {
  await open(`/audits/${id}`);
  await until(() => $('.queue'));
  const queue = [...document.querySelectorAll('button[id^="fix-"]')].map((one) => one.id.slice(4));
  expect(queue).toHaveLength(2);
  await issue(id, queue[0]!);
  expect($<HTMLButtonElement>('button[aria-label="Previous issue"]')!.disabled).toBe(true);
  expect(text('#main')).toContain('01 of 2');
  const first = text('h1');
  await click($('a[aria-label^="Next issue"]')!);
  await until(() => text('h1') !== first);
  expect(window.location.pathname).toBe(`/audits/${id}/issues/${queue[1]}`);
  expect($<HTMLButtonElement>('button[aria-label="Next issue"]')!.disabled).toBe(true);
});

it('says of a check that found nothing, or took no reading, that it did', async () => {
  await issue(id, 'core-h1-present');
  expect(text('#main')).toContain('No page has this issue');
  await issue(id, 'core-canonical-present');
  expect(text('#main')).toContain('This check took no reading');
  expect($('.issue-figures')).toBeNull();
});

it('gives no points to an advisory check', async () => {
  await issue(id, 'core-robots-meta');
  expect(figure('Worth')!.textContent).toBe('0points: advisory, not scored');
  // Its mark is a ring, not the square of a fail
  expect($('h1 .queue-shape circle')).not.toBeNull();
  expect(number('Pages with it')).toBe(3);
  expect(rows()).toHaveLength(3);
});

it('has no pages to list for an audit of one page', async () => {
  await issue(single, 'core-title-present');
  expect(figure('Pages with it')).toBeUndefined();
  expect($('.issue-pages')).toBeNull();
  expect(control('Copy for a developer')).toBeDefined();
});

it('says so when the audit has no such check, or there is no such audit', async () => {
  await issue(id, 'no-such-check');
  expect(text('#main')).toContain('This audit has no such check');
  await issue('2026-01-01-000000', 'core-title-present');
  expect(text('#main')).not.toContain('This audit has no such check');
  expect(text('h1')).toMatch(/not|no /i);
});

it('knows the place of a page that is past the rows on screen, among those with the issue', async () => {
  // Of 60 pages 55 have it
  const last = urls[54]!;
  await issue(id, `core-title-present?page=${encodeURIComponent(last)}`);
  await until(() => /\d+ of \d+/.test(text('.page-panel header') ?? text('.page-panel') ?? ''));
  expect(text('.page-panel')).toContain('55 of 55');
});
