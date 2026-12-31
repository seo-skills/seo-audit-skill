// @vitest-environment jsdom
/**
 * The page panel, section by section: every word, row and control of it as a
 * reader gets them, over a page that has some of everything (`HUB`).
 */
import { act } from 'react';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tempDatabase } from '../src/storage/audits-db/test-fixtures.js';
import type { PageOutcome } from '../src/storage/audits-db/test-fixtures.js';
import { closeStayingRows } from './components/charts/ClosedRow.js';
import { forgetEntries } from './lib/entry-store.js';
import { formatDate } from './lib/format.js';
import { surfaces, offered } from './test-desktop.js';
import { $, choose, click, close, control, csvColumn, exported, failing, open, page, press, text, type, until, useApp } from './test-app.js';
import { called, linkTarget, pageLink, startOf, store } from './test-site.js';

vi.mock('electron', async () => (await import('./test-desktop.js')).electron);

const { db, cleanup } = tempDatabase();
afterAll(cleanup);
useApp(() => db);
beforeEach(() => {
  localStorage.clear();
  forgetEntries();
  closeStayingRows();
  page.narrow = false;
});
afterEach(close);

const S = 'https://panel.test/';
const at = (path: string) => S + path;
const [HUB, A, B, C, ERR, OLD, FAR, LEAD, DEAD, FRESH, MANY] = ['hub', 'a', 'b', 'c', 'missing', 'old', 'far', 'lead', 'dead', 'fresh', 'many'].map(at) as [string, string, string, string, string, string, string, string, string, string, string];

/** The checks a page did not pass, and those it did, for one audit */
const outcomes = (table: Record<string, Record<string, Array<[string, PageOutcome['status'], string?, number?]>>>) =>
  Object.fromEntries(Object.entries(table).map(([category, rules]) => [category, Object.fromEntries(Object.entries(rules).map(([rule, list]) => [rule, list.map(([url, status, message, weight]) => ({ pageUrl: url, status, message: message ?? `${rule}: ${status}`, ...(weight !== undefined && { weight }) }))]))]));

const text1200 = (version: string) => Array.from({ length: 30 }, (_, i) => `<p>Line ${i}${i === 4 || i === 20 ? ` ${version}` : ''}</p>`).join('\n');
const images = [
  '<img src="/one.png" alt="A red shoe" width="640" height="480">',
  '<img src="/two.png" loading="lazy">',
  '<img src="/three.png" alt="" width="20">',
  '<img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" alt="dot">',
  ...Array.from({ length: 205 }, (_, i) => `<img src="/tile-${i}.jpg" alt="Tile ${i}">`),
].join('');
const structured = [
  '<script type="application/ld+json">{"@context":"https://schema.org","@type":["Product","Thing"],"name":"Shoe","price":5}</script>',
  '<script type="application/ld+json">{ "@type": "Broken", }</script>',
  '<div itemscope itemtype="https://schema.org/Person"><span itemprop="name">Ada</span></div>',
].join('');
/** `build` names its files anew each time, as a bundler does */
const html = (body: string, build = 'k3J9x2Lm') => `<!doctype html>\n<html><head><title>Hub</title>\n<script src="/_next/static/chunks/main-${build}.js"></script>\n</head><body>\n${body}\n</body></html>`;

const HUB_LINKS = [
  pageLink(B, 'Beta'),
  pageLink(A, 'alpha', { navigation: true, nofollow: true }),
  pageLink(at('gone'), 'Gone'),
  pageLink('https://other.test/x', 'Zed', { internal: false, sponsored: true }),
  pageLink('https://other.test/y', '', { internal: false, type: 'image', ugc: true }),
  pageLink(OLD, 'Old address'),
  pageLink('https://closed.test/', 'Dead', { internal: false }),
  pageLink(HUB, 'Top'),
  pageLink(HUB, 'Up', { navigation: true }),
  pageLink(at('canon'), '', { type: 'canonical' }),
];
const TARGETS = [
  linkTarget(HUB), linkTarget(A), linkTarget(B),
  linkTarget(at('gone'), { check: 'broken', status: 404, reason: 'HTTP 404' }),
  linkTarget('https://other.test/x', { internal: false, check: 'unverified', status: 403, reason: 'Answers bots with a 403' }),
  linkTarget('https://other.test/y', { internal: false, check: 'not-checked', status: null }),
  linkTarget(OLD, { status: 200, redirectsTo: HUB }),
  linkTarget('https://closed.test/', { internal: false, check: 'broken', status: null, reason: 'its domain does not resolve' }),
  linkTarget(at('canon'), { check: 'not-checked', status: null }),
];

const hubNow = {
  title: 'Hub', description: 'All about it', h1: 'The hub', canonical: at('canon'), indexability: 'canonicalised', indexabilityReason: 'its canonical names another page', depth: 2, wordCount: 250, responseMs: 950, sizeBytes: 9000,
  images: 209, inlinks: 4, outlinks: 1, externalLinks: 3, inSitemap: true, pageKind: 'article', render: 'done', lcpMs: 3000, cls: 0.05, domNodes: 900, mainHash: 'new', contentHash: 'new', nofollow: true,
  metrics: { title_words: 1, json_ld_blocks: 2, js_errors: 0, reading_ease: 60 },
} as const;
const hubBefore = {
  ...hubNow, title: 'Old hub', canonical: null, indexability: 'indexable', indexabilityReason: null, wordCount: 400, responseMs: 420, lcpMs: 1200, domNodes: 905, mainHash: 'old', contentHash: 'old', nofollow: false, images: 209,
  metrics: { title_words: 2, json_ld_blocks: 1, reading_ease: 60 },
} as const;

/** The earliest: the page is in it, its HTML is not */
const FIRST = store(db, { site: S, day: 10, pages: [[S], [HUB, { ...hubNow, title: null, firstStatus: 404, statusCode: 404, indexability: 'error', lcpMs: null, wordCount: 12, responseMs: 1100 }]], rules: outcomes({ core: { 'core-title-length': [[S, 'pass'], [HUB, 'fail', 'No title']] } }) });
const BEFORE = store(db, {
  site: S, day: 12, pages: [[S], [HUB, hubBefore], [LEAD], [MANY]],
  rules: outcomes({
    core: { 'core-title-length': [[S, 'pass'], [HUB, 'warn', 'Was short']], 'core-h1-present': [[HUB, 'fail', 'Had no H1']], 'core-canonical-present': [[HUB, 'warn', 'Had no canonical']] },
    perf: { 'perf-response-time': [[HUB, 'pass'], [S, 'pass'], [LEAD, 'pass'], [MANY, 'pass']], 'perf-dom-size': [[HUB, 'fail', 'Was too deep']], 'perf-unused-js': [[HUB, 'warn', 'Unused, then']], 'perf-unused-css': [[HUB, 'warn', 'Not run', 0]] },
    geo: { 'geo-llms-txt': [[HUB, 'warn', 'No llms.txt']], 'geo-semantic-html': [[HUB, 'warn', 'No main']] },
  }),
  advisory: ['geo-llms-txt', 'geo-semantic-html'],
  html: { [HUB]: { source: html(`<h1>The hub</h1>${text1200('then')}`, 'a8Fq71Zp') } },
});
/** Between the two: a crawl that did not reach the page */
const GAP = store(db, { site: S, day: 14, pages: [[S]], rules: outcomes({ core: { 'core-title-length': [[S, 'pass']] } }) });
const NOW = store(db, {
  site: S, day: 16,
  pages: [
    [S, { title: 'Start', inlinks: 1 }], [A, { title: 'A page', canonical: A }], [HUB, hubNow], [B, { title: 'B page' }], [C, { title: 'C page', canonical: HUB, indexability: 'canonicalised' }],
    [ERR, { title: 'Not found', firstStatus: 404, statusCode: 404, indexability: 'error', indexabilityReason: 'returned HTTP 404' }],
    [OLD, { title: 'Hub', firstStatus: 301, redirects: 1, redirectTarget: HUB, finalUrl: HUB }],
    [FAR, { title: 'Far away', firstStatus: 302, redirects: 3, redirectTarget: at('step'), finalUrl: A, depth: 0 }],
    [LEAD, { title: 'Lead', description: null, h1: null, canonical: null, inSitemap: false, inlinks: null, outlinks: null, externalLinks: 1 }],
    [DEAD, { state: 'error', error: 'timed out', statusCode: 0, firstStatus: 0, title: null, indexability: 'error', indexabilityReason: 'the page could not be fetched', responseMs: null, wordCount: null, domNodes: null, sizeBytes: null }],
    [FRESH, { title: 'Fresh' }], [MANY, { title: 'Many links' }],
  ],
  rules: outcomes({
    core: {
      'core-title-length': [[S, 'pass'], [HUB, 'fail', 'One word'], [FRESH, 'fail', 'Fresh and short']],
      'core-h1-present': [[HUB, 'pass'], [S, 'pass'], [A, 'pass'], [B, 'pass'], [C, 'pass'], [ERR, 'pass'], [OLD, 'pass'], [FAR, 'pass'], [LEAD, 'pass'], [FRESH, 'pass'], [MANY, 'pass']],
      'core-canonical-present': [[HUB, 'pass'], [S, 'pass'], [A, 'fail', 'None on A']],
    },
    perf: { 'perf-response-time': [[HUB, 'warn', 'It took 950 ms'], [A, 'pass']], 'perf-dom-size': [[HUB, 'warn', '900 nodes']], 'perf-unused-js': [[HUB, 'warn', 'The browser did not run', 0]], 'perf-unused-css': [[HUB, 'warn', 'Much unused']] },
    links: { 'links-depth': [[HUB, 'fail', 'Deep']] },
    legal: { 'legal-privacy-policy': [[HUB, 'fail', 'No policy']] },
    content: { 'content-word-count': [[HUB, 'warn', '250 words']] },
    geo: { 'geo-llms-txt': [[HUB, 'warn', 'No llms.txt']], 'geo-content-structure': [[HUB, 'fail', 'No answer']] },
  }),
  advisory: ['geo-llms-txt', 'geo-content-structure'],
  details: { 'links-depth': { [HUB]: { clicks: 7, path: [A, B] } } },
  // Times the category's: links 16, core 11, legal 10, and css 40, content 25, the other two 20. Neither the names nor these alone give that order
  weights: { 'core-title-length': 1, 'links-depth': 2, 'legal-privacy-policy': 10, 'perf-unused-css': 4, 'perf-dom-size': 2, 'perf-response-time': 2, 'content-word-count': 5 },
  links: {
    [HUB]: HUB_LINKS,
    [A]: [pageLink(HUB, 'Hub link'), pageLink(OLD, 'By the old name'), pageLink(OLD, 'And again')],
    [B]: [pageLink(HUB, '', { type: 'image' }), pageLink(HUB, 'the hub, once more')],
    [C]: [pageLink(HUB, '', { type: 'canonical' }), pageLink(HUB, 'Zebra', { sponsored: true })],
    [ERR]: [pageLink(HUB, 'Back to the hub', { navigation: true, nofollow: true })],
    [OLD]: [pageLink(HUB, '', { type: 'redirect' })],
    [MANY]: [...Array.from({ length: 250 }, (_, i) => pageLink(at(`many/${String(i).padStart(3, '0')}`), `Number ${249 - i}`)), pageLink(MANY, 'Top')],
  },
  targets: [...TARGETS, linkTarget(MANY), ...Array.from({ length: 250 }, (_, i) => linkTarget(at(`many/${String(i).padStart(3, '0')}`)))],
  html: { [HUB]: { source: html(`<h1>The hub</h1>${text1200('now')}${images}${structured}`), rendered: html(`<h1>The hub, run</h1>${text1200('now')}`) }, [A]: { source: html('<p>Nothing here</p>') } },
  files: { robots: { url: at('robots.txt'), origin: 'https://panel.test', outcome: 'ok', status: 200, content: 'User-agent: *\nDisallow: /missing\nAllow: /hub' }, sitemap: { urls: [HUB], entries: [], sources: [at('sitemap.xml')], isIndex: false, skippedSitemaps: 0, documents: [], complete: false, gaps: [{ url: at('sitemap-2.xml'), reason: 'timed out' }] } } as never,
  linkScores: { [HUB]: 12.345 },
});
const LATER = store(db, { site: S, day: 18, pages: [[S], [HUB, { ...hubNow, title: 'Hub, later' }]], rules: outcomes({ core: { 'core-title-length': [[S, 'pass'], [HUB, 'pass']] } }), html: { [HUB]: { source: html(`<h1>The hub</h1>${text1200('later')}`) } } });
const day = (n: number) => formatDate(startOf(n));

const comparing = (n: number) => [...document.querySelectorAll<HTMLElement>('button')].find((one) => /^Compare with .*Choose another crawl$/.test(one.getAttribute('aria-label') ?? '') && one.getAttribute('aria-label')!.includes(`the crawl of ${day(n)}.`));

const here = () => new URLSearchParams(window.location.search);
const address = (url: string, section?: string, more: Record<string, string> = {}, audit = NOW) => `/audits/${audit}/pages?${new URLSearchParams({ page: url, ...(section && { section }), ...more })}`;
const clean = (element: Element | null | undefined) => element?.textContent?.replace(/\s+/g, ' ').trim() ?? null;
const content = () => $('.panel-content')!;
const said = () => clean($('.panel-content'))!;
const rows = (within: string) => [...document.querySelectorAll(`${within} tr`)].map((row) => [...row.children].map(clean));
/** Opens a section and waits for what it reads */
async function show(url: string, section: string, wait: () => unknown, more: Record<string, string> = {}, audit = NOW) {
  await open(address(url, section, more, audit));
  await until(wait);
}

const tabs = () => Object.fromEntries([...document.querySelectorAll('.panel-tab')].map((tab) => [tab.firstElementChild!.textContent, tab.querySelector('.figure')?.textContent ?? null]));
const table = (label: string) => rows(`.panel-content [aria-label="${label}"]`);
const block = (title: string | RegExp) => [...document.querySelectorAll('.panel-content section')].find((one) => (typeof title === 'string' ? clean(one.querySelector('h3')) === title : title.test(clean(one.querySelector('h3')) ?? '')));
/** Where a link of the panel leads: the panel's part of its address, without the page */
const leads = (link: Element | undefined | null) => {
  const to = new URL(link!.getAttribute('href')!, S);
  to.searchParams.delete('page');
  return Object.fromEntries(to.searchParams);
};
const linkTo = (name: string, within: ParentNode = content()) => control(name, within);
/** The panel with everything it counts */
const counted = () => !/Reading…|Comparing…/.test(said()) && ![...document.querySelectorAll('.panel-cells dd')].some((one) => clean(one)!.startsWith('…')) && tabs()['Links in'] !== null;

describe('the header', () => {
  it.each<[string, string, string, string]>([
    ['a page elsewhere canonical', HUB, 'Hub', `https://panel.test/hub ↗200canonical elsewhereaudited ${day(16)}`],
    ['a redirect: its own status, not that of its end', FAR, 'Far away', `https://panel.test/far ↗302redirectsaudited ${day(16)}`],
    ['an error page', ERR, 'Not found', `https://panel.test/missing ↗404erroraudited ${day(16)}`],
    ['no answer, and its address for a title', DEAD, 'https://panel.test/dead', `https://panel.test/dead ↗no answererroraudited ${day(16)}`],
  ])('says what the page is: %s', async (_what, url, title, line) => {
    await show(url, 'images', () => clean($('.panel-title p'))?.includes('audited'));
    expect([clean($('#panel-title')), clean($('.panel-title p'))]).toEqual([title, line]);
    const link = $<HTMLAnchorElement>('.panel-title a')!;
    expect([link.getAttribute('href'), link.target, link.title]).toEqual([url, '_blank', `Open ${url}`]);
    // What is an error is said in its colour, too
    expect(Boolean($('.panel-title p [style*="color-fail"]'))).toBe(url === ERR);
  });

  it('goes to the page before and after it in the list, and has nothing beyond its ends', async () => {
    const list = [S, A, HUB];
    const step = (name: string) => control(name, $('.panel-actions')!)!;
    const state = () => [here().get('page'), text('.panel-actions .figure'), ...['Previous page', 'Next page'].map((name) => [step(name).getAttribute('aria-disabled'), step(name).title])];
    await show(A, 'images', () => text('.panel-actions .figure'));
    expect(state()).toEqual([A, 'Page 2 of 12', [null, list[0]], [null, list[2]]]);
    await click(step('Next page'));
    await until(() => text('.panel-actions .figure') === 'Page 3 of 12');
    // The section stays, so one thing can be read page after page
    expect([here().get('page'), here().get('section')]).toEqual([HUB, 'images']);
    // Until the place of the page is known, its buttons lead nowhere
    await click(step('Previous page'));
    await until(() => text('.panel-actions .figure') === 'Page 2 of 12');
    await click(step('Previous page'));
    await until(() => text('.panel-actions .figure') === 'Page 1 of 12');
    expect(state()).toEqual([S, 'Page 1 of 12', ['true', 'There is no previous page in this list'], [null, A]]);
    await click(step('Previous page'));
    expect(here().get('page')).toBe(S);
    await show(MANY, 'images', () => text('.panel-actions .figure') === 'Page 12 of 12');
    expect(state().at(-1)).toEqual(['true', 'There is no next page in this list']);
    // A list the page is not in
    await open(`${address(HUB, 'images')}&f=${encodeURIComponent('state=error')}`);
    await until(() => step('Next page').title.includes('not in the list'));
    expect([text('.panel-actions .figure'), step('Next page').title]).toEqual([null, 'This page is not in the list behind the panel']);
  });

  it('copies its address and says so for a moment, or that it could not', async () => {
    for (const [answer, words] of [[() => Promise.resolve(), 'Copied'], [() => Promise.reject(new Error('refused')), 'Copy failed']] as const) {
      const writeText = vi.fn(answer);
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
      await show(HUB, 'links-in', () => control('Copy link'), { 'l.rel': 'nofollow' });
      await click(control('Copy link')!);
      expect(writeText.mock.calls).toEqual([[window.location.href]]);
      expect(control(words)).toBeTruthy();
      expect(control('Copy link')).toBeUndefined();
    }
  });

  it('is expanded and shrunk by one button, which leaves the way back to the list by name', async () => {
    await show(HUB, 'images', () => control('Expand to the whole window'));
    const expand = () => control('Expand to the whole window')!;
    expect([expand().getAttribute('aria-pressed'), $('#screen')!.hasAttribute('inert'), control('← Pages')]).toEqual(['false', false, undefined]);
    expect(control('Close, back to pages')).toBeTruthy();
    await click(expand());
    expect([expand().getAttribute('aria-pressed'), $('#screen')!.hasAttribute('inert'), control('Close, back to pages'), $('.page-panel')!.dataset.expanded]).toEqual(['true', true, undefined, 'true']);
    // Only what the reader did is kept, for the next page and the next visit
    await open(address(A));
    await until(() => control('← Pages'));
    await click(expand());
    expect([expand().getAttribute('aria-pressed'), $('#screen')!.hasAttribute('inert')]).toEqual(['false', false]);
    await open(address(A));
    await until(() => control('Close, back to pages'));
  });

  it.each<[string, () => unknown]>([
    ['its button', () => click(control('Close, back to pages')!)],
    ['Escape', () => press('Escape')],
  ])('closes with %s, and the list has its filters, its order and its place as before', async (_by, leave) => {
    const list = { q: 'a', sort: 'url', f: 'state=audited', from: '1' };
    await open(address(HUB, 'links-in', { ...list, 'l.rel': 'nofollow', 'l.from': '0', check: 'x', against: BEFORE, find: 'x', raw: '1', source: 'html', document: 'rendered' }));
    await until(() => $('.page-panel'));
    await leave();
    await until(() => !$('.page-panel'));
    expect(Object.fromEntries(here())).toEqual(list);
  });

  it('counts in its menu what each section has', async () => {
    await show(HUB, 'overview', () => tabs()['Changes'] !== null && counted());
    expect(tabs()).toEqual({ Overview: null, Issues: '7 +2 advisory', Changes: '19', 'Links in': '7', 'Links out': '8', Images: '208', 'Structured data': '3', Measurements: '16', Source: null, History: '4' });
  });

  it('opens every section from its menu, and keeps it in the address', async () => {
    await show(HUB, 'overview', () => $('.panel-tab'));
    for (const [name, id] of [['Issues', 'issues'], ['Changes', 'changes'], ['Links in', 'links-in'], ['Links out', 'links-out'], ['Images', 'images'], ['Structured data', 'structured-data'], ['Measurements', 'measurements'], ['Source', 'source'], ['History', 'history'], ['Overview', 'overview']] as const) {
      const tab = [...document.querySelectorAll<HTMLElement>('.panel-tab')].find((one) => one.firstElementChild!.textContent === name)!;
      await click(tab);
      expect([here().get('section'), $('.panel-content')!.dataset.section, $('.panel-tab[aria-current]')!.firstElementChild!.textContent, content().getAttribute('aria-label')]).toEqual([id, id, name, name]);
    }
  });
});

const cells = () => Object.fromEntries([...document.querySelectorAll('.panel-cells > div')].map((one) => [clean(one.firstElementChild), clean(one.lastElementChild)]));

describe('Overview', () => {
  const facts = () => Object.fromEntries(table('The page').map(([name, value]) => [name, value]));
  const row = (id: string) => $<HTMLDetailsElement>(`.panel-content #${id}`);
  /** Shown when it is asked for */
  async function openFacts() {
    expect([row('page-facts')!.open, $('.panel-content [aria-label="The page"]')]).toEqual([false, null]);
    await click(row('page-facts')!.querySelector('summary')!);
    await until(() => $('.panel-content [aria-label="The page"]'));
  }

  it('has the numbers of the page beside those of the audit before, advisory ones apart', async () => {
    await show(HUB, 'overview', counted);
    expect(cells()).toEqual({
      Fails: '3 ▲1 more than in the audit compared with+1 advisory', Warnings: '4 ▲1 more than in the audit compared with+1 advisory',
      'Links in': '5 from 4 pages +2 canonical or redirect', 'Main content appears': '3,000 ms ▲1,800 ms later than in the audit compared with',
    });
    // Against the first audit it has more of both; seen from the one before, fewer
    await open(address(HUB, 'overview', {}, LATER));
    await until(() => tabs()['Changes'] !== null);
    expect([cells().Fails, cells().Warnings]).toEqual(['0 ▼3 fewer than in the audit compared with', '0 ▼4 fewer than in the audit compared with']);
    expect([...document.querySelectorAll('.panel-cells small')].map((one) => (one as HTMLElement).style.color)).toEqual(['var(--color-pass)', 'var(--color-pass)', '']);
    await show(LEAD, 'overview', counted);
    expect(cells()).toEqual({ Fails: '0 same', Warnings: '0 same', 'Links in': '0', 'Response time': '100 ms' });
    await show(DEAD, 'overview', counted);
    expect(cells()).toEqual({ Fails: '0', Warnings: '0', 'Links in': '0', 'Response time': 'not known' });
    // An audit without a list of links has the crawl's own count
    await open(address(HUB, 'overview', {}, BEFORE));
    await until(() => cells()['Pages linking in']);
    expect(cells()['Pages linking in']).toBe('4');
  });

  it('says what changed since the audit before that has the page, and leads to all of it', async () => {
    await show(HUB, 'overview', counted);
    const since = `Changed since ${day(12)}`;
    const part = block(since)!;
    // One sentence; Changes has every value before and after
    expect(clean(part)).toBe(`${since}All 19 changesIndexability, canonical and title changed. Words of main content 400 → 250. Issues: appeared 1, resolved 1, not measured this time 2 +1 advisory, not measured before 4 +1 advisory, now fails 1, now warns 1. 2 numbers moved. The text was edited. See it side by side`);
    expect(leads(linkTo('All 19 changes', part))).toEqual({ section: 'changes' });
    expect(leads(linkTo('See it side by side', part))).toEqual({ section: 'source', against: BEFORE });
  });

  it('says so of a page only this audit has, and of a text that cannot be set side by side', async () => {
    await show(FRESH, 'overview', counted);
    expect(clean(block('New in this audit'))).toBe(`New in this auditThe audit of ${day(14)} did not request this address: the page is new, or that crawl did not reach it. There is nothing to compare it with.`);
    await show(A, 'overview', counted);
    expect(leads(linkTo('See its source', block('New in this audit')!))).toEqual({ section: 'source', against: 'none' });
    await show(LEAD, 'overview', counted);
    expect(clean(block(`Changed since ${day(12)}`)!.querySelector('p'))).toBe('Title changed. 1 number moved. The HTML of both audits is not stored, so the text cannot be set side by side. It is not known whether the page changed or the measurement: the HTML of the two audits was not compared.');
    expect(linkTo('All 2 changes')).toBeTruthy();
    // Against a later one it is not "since", and Before is still the older of the two
    await open(address(HUB, 'overview', { against: LATER }));
    await until(() => said().includes('Title changed'));
    expect(block('Changed between the two audits')).toBeTruthy();
    // And what is not known to be before is not in the numbers either
    expect(cells().Fails).toBe('3 +1 advisory');
  });

  it('draws its issues audit by audit, each column that audit of the page, and what was not there as not measured', async () => {
    await show(HUB, 'overview', counted);
    const columns = [...block('Issues on this page, by audit')!.querySelectorAll('[data-column]')];
    const at = (audit: string) => columns.find((one) => one.getAttribute('data-column') === audit)!;
    // The oldest first, and as many of this audit as its Issues section has
    expect(columns.map((one) => one.getAttribute('data-column'))).toEqual([FIRST, BEFORE, GAP, NOW, LATER]);
    expect(text(`[data-column="${NOW}"] .chart-column-value`)).toBe(tabs()['Issues']!.split(' ')[0]);
    expect(new URL(at(BEFORE).querySelector('a')!.getAttribute('href')!, S).pathname).toBe(`/audits/${BEFORE}/pages`);
    // An audit that did not have the page has neither a number nor a link
    expect([clean(at(GAP).querySelector('.chart-column-box')), at(GAP).querySelector('a')]).toEqual(['not measured', null]);
  });

  it('counts the links in by place, and a press lists as many', async () => {
    await show(HUB, 'overview', () => counted() && $('.panel-content [data-part=navigation]'), { 'l.rel': 'followed' });
    const number = (place: string) => clean($(`.panel-content [data-part=${place}] .chart-number`))!.split(' ')[0];
    expect([number('content'), number('navigation')]).toEqual(['6', '1']);
    expect(clean(block('Links in, by place'))).toContain('With 2 canonical or redirect, which are listed as content.');
    await click($('.panel-content [data-part=content] a')!);
    await until(() => document.querySelectorAll('.tbl-links tbody tr').length === 6);
    expect([here().get('section'), here().get('l.place'), here().has('l.rel'), here().get('page')]).toEqual(['links-in', 'content', false, HUB]);
  });

  it('says in the closed row whether other pages are duplicates of it', async () => {
    await show(HUB, 'overview', () => row('page-duplicates') && !clean(row('page-duplicates'))!.includes('…'));
    expect(clean(row('page-duplicates'))).toMatch(/^Duplicates of this page (no other page|not known|Same|Similar)/);
    expect(row('page-duplicates')!.open).toBe(false);
  });

  it('names the five that weigh most first, each on its way to its issue', async () => {
    await show(HUB, 'overview', counted);
    const first = block('Fix first on this page')!;
    expect([...first.querySelectorAll('tr')].map((row) => [clean(row.children[0]), leads(row.querySelector('a')).check, clean(row.querySelector('div'))])).toEqual([
      ['Fails', 'links-depth', 'Deep'], ['Fails', 'core-title-length', 'One word'], ['Fails', 'legal-privacy-policy', 'No policy'], ['Warning', 'perf-unused-css', 'Much unused'], ['Warning', 'content-word-count', '250 words'],
    ]);
    expect(leads(first.querySelector('tr a'))).toEqual({ section: 'issues', check: 'links-depth' });
    // In words that say what to do, where there are some
    expect(clean(first.querySelectorAll('tr a')[1])).toBe("Name the page's topic in more than two words");
    expect(leads(linkTo('All 7 issues', first))).toEqual({ section: 'issues' });
    await show(FRESH, 'overview', counted);
    expect([...block('Fix first on this page')!.querySelectorAll('tr')].length).toBe(1);
    expect(block('Fix first on this page')!.querySelectorAll('a')).toHaveLength(1);
    await show(LEAD, 'overview', counted);
    expect(clean(block('Fix first on this page'))).toBe('Fix first on this pageNo scored check failed or warned on this page.');
    await show(DEAD, 'overview', counted);
    expect(clean(block('Fix first on this page'))).toBe('Fix first on this pageThe page gave no answer, so no check could run on it.');
    // What gave no page has no duplicates to look for
    expect(row('page-duplicates')).toBeNull();
  });

  const COMMON = { Sitemap: 'Not known: this audit read no sitemap', 'robots.txt': 'Googlebot may fetch it', 'Browser render': 'Not asked for', 'Language and kind': 'en · text/html' };
  const none = { 'Meta description': 'none', H1: 'none', Canonical: 'none' };
  it.each<[string, string, Record<string, string>]>([
    ['a page with everything', HUB, {
      Status: '200', Indexability: 'Canonical elsewhere (its canonical names another page) · its links are not to be followed (nofollow)', 'robots.txt': 'Googlebot may fetch it', Sitemap: 'Listed',
      Title: 'Hub', 'Meta description': 'All about it', H1: 'The hub', Canonical: 'https://panel.test/canon', 'Links to it': '2 clicks from the start page. 5 links from 4 pages. Link Score 12.3. See which',
      'Links from it': '1 page of the site, 3 links to other sites. See them', 'Language and kind': 'en · article · text/html', 'Browser render': 'Rendered', 'Stored HTML': 'View stored HTMLView the rendered pageCompare with the previous crawl',
    }],
    ['one that names itself as its canonical', A, { ...COMMON, ...none, Status: '200', Indexability: 'Indexable', Title: 'A page', Canonical: 'Names this page', 'Links to it': '1 click from the start page. 1 link from 1 page.', 'Links from it': '0 pages of the site, 0 links to other sites. See them', 'Stored HTML': 'View stored HTMLCompare with the previous crawl' }],
    ['one whose numbers are not known', LEAD, { ...COMMON, ...none, Status: '200', Indexability: 'Indexable', Sitemap: 'Not listed in what could be read of the sitemaps', Title: 'Lead', 'Links to it': '1 click from the start page. How many pages link here is not known: a crawl counts it at its end.', 'Links from it': '1 link to another site. See them', 'Stored HTML': `Audit ${NOW} has no HTML of ${LEAD}.` }],
    ['a redirect over several addresses', FAR, { ...COMMON, ...none, Status: '302', Redirects: '302 to https://panel.test/step, then 2 more redirects. Ends at https://panel.test/a with 200. Everything below is of the page it ends at. The addresses in between are not stored.', Indexability: 'Indexable', Title: 'Far away', 'Links to it': 'The start page. 0 pages of the site link here.', 'Links from it': '0 pages of the site, 0 links to other sites. See them', 'Stored HTML': `Audit ${NOW} has no HTML of ${FAR}.` }],
    ['a redirect straight to its end', OLD, { ...COMMON, ...none, Status: '301', Redirects: '301 to https://panel.test/hub. Ends at that address with 200. Everything below is of the page it ends at.', Indexability: 'Indexable', Title: 'Hub', 'Links to it': '1 click from the start page. 3 links from 2 pages.', 'Links from it': '0 pages of the site, 0 links to other sites. See them', 'Stored HTML': `Audit ${NOW} has no HTML of ${OLD}.` }],
    ['one that robots.txt closes', ERR, { ...COMMON, ...none, Status: '404', Indexability: 'Error (returned HTTP 404)', 'robots.txt': 'Googlebot may not fetch it (Disallow: /missing)', Title: 'Not found', 'Links to it': '1 click from the start page. 0 pages of the site link here.', 'Links from it': '0 pages of the site, 0 links to other sites. See them', 'Stored HTML': `Audit ${NOW} has no HTML of ${ERR}.` }],
    ['no answer', DEAD, { ...COMMON, Status: 'Error: timed out.', Indexability: 'Error (the page could not be fetched)', Title: 'not read', 'Meta description': 'not read', H1: 'not read', Canonical: 'not read', 'Links to it': '1 click from the start page. 0 pages of the site link here.', 'Links from it': '0 pages of the site, 0 links to other sites. See them', 'Stored HTML': `Audit ${NOW} has no HTML of ${DEAD}.` }],
  ])('has every fact of %s', async (_what, url, expected) => {
    await show(url, 'overview', counted);
    await openFacts();
    expect(facts()).toEqual(expected);
  });

  it('keeps The page open from page to page once it is opened, and closed once it is closed', async () => {
    const step = async (name: string, of: string) => {
      await click(control(name, $('.panel-actions')!)!);
      await until(() => here().get('page') === of && row('page-facts'));
    };
    await show(S, 'overview', () => text('.panel-actions .figure') && row('page-facts'));
    await openFacts();
    await step('Next page', A);
    expect(row('page-facts')!.open).toBe(true);
    expect(facts().Canonical).toBeTruthy();
    // Of this page, and not what was read for the one before
    await step('Next page', HUB);
    expect([row('page-facts')!.open, facts().Title]).toEqual([true, expect.stringContaining('Hub')]);
    // Another list, another visit
    await show(LEAD, 'overview', () => row('page-facts'));
    expect(row('page-facts')!.open).toBe(true);
    // The others open where they were opened, and nowhere else
    await show(HUB, 'overview', () => row('page-duplicates'));
    await click(row('page-duplicates')!.querySelector('summary')!);
    expect(row('page-duplicates')!.open).toBe(true);
    await click(row('page-facts')!.querySelector('summary')!);
    await until(() => text('.panel-actions .figure'));
    await step('Previous page', A);
    await until(() => row('page-duplicates'));
    expect([row('page-facts')!.open, row('page-duplicates')!.open]).toEqual([false, false]);
  });

  it('leads from a fact to what is behind it', async () => {
    await show(HUB, 'overview', counted);
    await openFacts();
    expect(Object.fromEntries(['See which', 'See them', 'View stored HTML', 'View the rendered page', 'Compare with the previous crawl'].map((name) => [name, leads(linkTo(name))]))).toEqual({
      'See which': { section: 'links-in' }, 'See them': { section: 'links-out' }, 'View stored HTML': { section: 'source', source: 'html', against: 'none' },
      'View the rendered page': { section: 'source', source: 'rendered', against: 'none' }, 'Compare with the previous crawl': { section: 'source' },
    });
    expect($('.panel-content a[href="https://panel.test/canon"]')!.getAttribute('target')).toBe('_blank');
  });
});

describe('Issues', () => {
  const cards = (within: ParentNode = content()) => [...within.querySelectorAll('.font-mono')].map(clean).filter((one) => /^[a-z]+-[a-z0-9-]+$/.test(one!));

  it('counts them by what came of them, and has the heaviest first in each', async () => {
    await show(HUB, 'issues', () => block('Issues on this page'));
    expect([...content().firstElementChild!.children].map(clean)).toEqual(['3 fail', '4 warnings', '2 advisory', '2 pass', '1 not measured']);
    expect(cards(block('Issues on this page')!)).toEqual(['links-depth', 'core-title-length', 'legal-privacy-policy', 'perf-unused-css', 'content-word-count', 'perf-dom-size', 'perf-response-time']);
    expect(cards(block('Advisory')!)).toEqual(['geo-content-structure', 'geo-llms-txt']);
    expect(clean(block('Advisory')!.querySelector('p'))).toBe('Reported, and never part of the score.');
    const unmeasured = $<HTMLDetailsElement>('.panel-content > details')!;
    expect([clean(unmeasured.querySelector('summary')), unmeasured.open, cards(unmeasured)]).toEqual(['Not measured 1', false, ['perf-unused-js']]);
  });

  it('says of each number what it is, one or many, and what is not known of the passes', async () => {
    const line = () => [...content().firstElementChild!.children].map(clean);
    await show(FRESH, 'issues', () => block('Issues on this page'));
    expect(line()).toEqual(['1 fails', '0 warnings', 'at least 1 passes', '0 not measured']);
    expect(said()).toContain('2 more checks passed on some pages and did not run on others. Passes are stored as a count, so whether this page is among them is not known.');
    await show(LEAD, 'issues', () => said().includes('No scored check'));
    expect(line()).toEqual(['0 fail', '0 warnings', 'at least 1 passes', '0 not measured']);
    await show(DEAD, 'issues', () => said().includes('no answer, so'));
    expect(line()).toEqual(['0 fail', '0 warnings', '0 pass', '0 not measured']);
  });

  it.each<[string, () => Element | null | undefined]>([
    ['content-word-count', () => block('Issues on this page')], ['geo-llms-txt', () => block('Advisory')], ['perf-unused-js', () => $('.panel-content > details[open]')],
  ])('opens at the check of the address: %s', async (check, within) => {
    await show(HUB, 'issues', () => within(), { check });
    const open = [...document.querySelectorAll('.panel-content button[aria-expanded=true]')].filter((one) => clean(one) === 'Less');
    expect(open.map((one) => one.getAttribute('aria-label'))).toEqual([`Less about ${check === 'perf-unused-js' ? check : called(check)}`]);
    expect(within()!.contains(open[0]!)).toBe(true);
  });

  it('opens a card to its details, and leads from it to all the pages with the issue', async () => {
    await show(HUB, 'issues', () => block('Issues on this page'));
    expect(block('Issues on this page')!.querySelector('a')).toBeNull();
    await click(control(`More about ${called('links-depth')}`)!);
    const link = [...block('Issues on this page')!.querySelectorAll('a')].find((one) => one.getAttribute('href')!.includes('issue'));
    expect(new URL(link!.getAttribute('href')!, S).searchParams.getAll('f')).toEqual(['issue=links-depth']);
    expect(said()).not.toContain('Clicks: 7');
    await click(control('Details · 3 items')!);
    expect(said()).toContain(`Hide detailsClicks: 7Path (2)${A}${B}`);
  });
});

describe('Changes', () => {
  const dates = () => clean($('.panel-content p'));
  const groups = () => Object.fromEntries([...block('Issues')!.querySelectorAll('h4, summary')].map((head) => [clean(head), [...head.parentElement!.querySelectorAll('li')].map(clean)]));

  it('sets the page beside itself in the audit before that has it: facts, issues and numbers', async () => {
    await show(HUB, 'changes', () => block('Numbers'));
    expect(dates()).toBe(`${day(12)} → ${day(16)}`);
    expect(table('What changed on the page')).toEqual([
      ['Changed', 'Before', 'After'], ['Indexability', 'indexable', 'canonicalised (its canonical names another page)'], ['Canonical', 'none', 'https://panel.test/canon'], ['Title', 'Old hub', 'Hub'], ['Words of main content', '400', '250'],
    ]);
    expect(clean(block('The page'))).toContain('The main content was edited.Same in both: Status code, Meta description, H1, In sitemap');
    expect(groups()).toEqual({
      'Appeared 1': [`${called('perf-response-time')}perf-response-timePasses→WarningIt took 950 ms`],
      'Resolved 1': [`${called('core-h1-present')}core-h1-presentFails→PassesHad no H1`],
      'Not measured this time 2 +1 advisory': [`${called('core-canonical-present')}core-canonical-presentWarning→Not runHad no canonical`, `${called('perf-unused-js')}perf-unused-jsWarning→Not measuredThe browser did not run`, `${called('geo-semantic-html')}geo-semantic-html · advisoryWarning→Not runNo main`],
      'Not measured before 4 +1 advisory': [`${called('perf-unused-css')}perf-unused-cssNot measured→WarningMuch unused`, `${called('links-depth')}links-depthNot run→FailsDeep`, `${called('content-word-count')}content-word-countNot run→Warning250 words`, `${called('legal-privacy-policy')}legal-privacy-policyNot run→FailsNo policy`, `${called('geo-content-structure')}geo-content-structure · advisoryNot run→FailsNo answer`],
      'Now fails 1': [`${called('core-title-length')}core-title-lengthWarning→FailsOne word`],
      'Now warns 1': [`${called('perf-dom-size')}perf-dom-sizeFails→Warning900 nodes`],
      // The site has the file or not, whichever page is open: no change of this one
      'About the site, not this page 1': [`${called('geo-llms-txt')}geo-llms-txt · advisoryStill thereNo llms.txt`],
    });
    // The later audit's numbers are the ones the menu, the Issues section and Overview have
    expect(clean(block('Issues')!.querySelector('p'))).toBe('Issues found: 5 +2 advisory in the earlier audit, 7 +2 advisory in the later one. Advisory results are reported, and never part of the score.');
    expect(tabs().Issues).toBe('7 +2 advisory');
    // Red is what got worse, green what is fixed, and nothing else is either
    expect(Object.fromEntries([...block('Issues')!.querySelectorAll<HTMLElement>('h4')].map((one) => [clean(one)!.replace(/ \d.*$/, ''), one.style.color.replace('var(--color-', '').replace(')', '')]))).toEqual({ Appeared: 'fail', Resolved: 'pass', 'Not measured this time': 'text', 'Not measured before': 'text', 'Now fails': 'fail', 'Now warns': 'text' });
    // What changed first, then what moved by itself, then what one of them did not measure
    expect(table('Numbers, before and after')).toEqual([
      ['Number', 'Before', 'After', 'Note'],
      ['Largest Contentful Paint', '1,200 ms', '3,000 ms', ''], ['JSON-LD blocks', '1', '2', ''], ['DOM nodes', '905', '900', 'too small a difference to count'], ['Response time', '420 ms', '950 ms', 'differs on every run'],
      ['Words in the title', '2', '1', 'shown for reference'], ['Uncaught JavaScript errors', 'not measured', '0', 'not measured in the earlier crawl'],
    ]);
    expect(clean(block('Numbers'))).toMatch(/8 more are the same in both\.$/);
  });

  it('says what could not be compared, and leads to the two texts and to the other audit', async () => {
    await show(LEAD, 'changes', () => block('Numbers'));
    expect(clean(block('The page'))).toContain('Same in both: Status code, Indexability, Canonical, Meta description, H1, Words of main contentNot compared: In sitemap (a crawl read no sitemap, or did not store it)');
    expect(clean(block('Issues'))).toBe('IssuesNo issue on this page in either audit.');
    expect(leads(linkTo('Compare text and HTML'))).toEqual({ section: 'source', against: BEFORE });
    const other = new URL(linkTo('The page in the earlier audit')!.getAttribute('href')!, S);
    expect([other.pathname, other.searchParams.get('page')]).toEqual([`/audits/${BEFORE}/pages`, LEAD]);
  });

  it('is of another audit on request, which stays in the address, and Before is the older one either way', async () => {
    await show(HUB, 'changes', () => block('Numbers'));
    const choices = async () => {
      await click(control('Compare with another audit')!);
      return [...document.querySelectorAll('[role^=menuitem]')].map((one) => [one.textContent!.replace(/\s+/g, ' ').trim(), one.getAttribute('aria-checked')]);
    };
    expect(await choices()).toEqual([[`${day(18)}${LATER}`, 'false'], [`${day(14)}page not in it`, 'false'], [`✓${day(12)}${BEFORE}`, 'true'], [`${day(10)}${FIRST}`, 'false']]);
    await click([...document.querySelectorAll<HTMLElement>('[role^=menuitem]')][0]!);
    await until(() => dates() === `${day(16)} → ${day(18)}` && table('What changed on the page').length > 0);
    expect(here().get('against')).toBe(LATER);
    expect(table('What changed on the page')[1]).toEqual(['Title', 'Hub', 'Hub, later']);
    expect(linkTo('The page in the later audit')).toBeTruthy();
    // The link opens the same comparison
    await open(window.location.pathname + window.location.search);
    await until(() => table('What changed on the page')[1]?.[2] === 'Hub, later');
    // One that did not reach the page
    await open(address(HUB, 'changes', { against: GAP }));
    await until(() => block('Not in the audit it is compared with'));
    expect(clean(block('Not in the audit it is compared with'))).toContain(`The audit of ${day(14)} did not request this address: that crawl did not reach it. There is nothing to compare it with. See the page’s source`);
    expect(linkTo('Compare text and HTML')).toBeUndefined();
    expect(tabs()['Changes']).toBeNull();
  });

  it('has what the one audit found on a page that only it has', async () => {
    await show(FRESH, 'changes', () => block('What this audit found on it'));
    expect(clean(block('New in this audit'))).toBe(`New in this auditThe audit of ${day(14)} did not request this address: the page is new, or that crawl did not reach it. There is nothing to compare it with. See the page’s source`);
    expect([...block('What this audit found on it')!.querySelectorAll('li')].map(clean)).toEqual([`${called('core-title-length')}core-title-lengthFailsFresh and short`]);
    await show(DEAD, 'changes', () => block('What this audit found on it'));
    expect(clean(block('What this audit found on it'))).toContain('No issue.');
    await open(address(HUB, 'changes', { against: BEFORE }, GAP));
    await until(() => block('What the other audit found on it'));
    expect(block('What the other audit found on it')!.querySelectorAll('li').length).toBe(7);
    expect(tabs()).toEqual({ Changes: null });
  });
});

describe('the lists of links', () => {
  const rowsOf = () => [...document.querySelectorAll('.tbl-links tbody tr')];
  const listed = () => rowsOf().map((row) => [...row.children].map(clean));
  const select = (label: string) => $<HTMLSelectElement>(`.panel-content select[aria-label="${label}"]`)!;
  const ready = () => $('.tbl-links');
  const EXPORT = 'Export CSV of these links';
  /** Of a row, in the words of its page or address: enough to tell the rows apart */
  const names = () => listed().map(([url, anchor]) => `${url!.replace(/↗.*/, '').replace(S, '/')} ${anchor}`);
  const INCOMING = ['/a Hub link', '/b image without alt text', '/b the hub, once more', '/c –', '/c Zebra', '/missing Back to the hub', '/old –'];
  const OUTGOING = ['/b Beta', '/a alpha', '/gone Gone', 'https://other.test/x Zed', 'https://other.test/y image without alt text', '/old Old address', 'https://closed.test/ Dead', '/canon –'];
  const only = (all: string[], ...at: number[]) => at.map((i) => all[i]!);

  it('have every link with where it stands, its rel, its kind and what came of it', async () => {
    await show(HUB, 'links-in', ready);
    expect(rows('.tbl-links')[0]).toEqual(['From page', 'Anchor text', 'Where', 'Rel', 'Kind', 'Status']);
    expect(listed()).toEqual([
      ['https://panel.test/a↗', 'Hub link', 'Content', 'followed', 'Text', '200'], ['https://panel.test/b↗', 'image without alt text', 'Content', 'followed', 'Image', '200'], ['https://panel.test/b↗', 'the hub, once more', 'Content', 'followed', 'Text', '200'],
      ['https://panel.test/c↗', '–', '–', 'followed', 'Canonical', '200'], ['https://panel.test/c↗', 'Zebra', 'Content', 'sponsored', 'Text', '200'], ['https://panel.test/missing↗', 'Back to the hub', 'Navigation', 'nofollow', 'Text', '404'],
      ['https://panel.test/old↗redirects to https://panel.test/hub', '–', '–', 'followed', 'Redirect', '301'],
    ]);
    expect(rowsOf().filter((row) => row.querySelector<HTMLElement>('.figure')!.style.color === 'var(--color-fail)').map((row) => clean(row.children[1]))).toEqual(['Back to the hub']);
    expect(said()).toContain('5 links from 4 pages. 1 is nofollow. 1 page names this one as its canonical. 1 URL redirects here. The list has all 7: 5 links, 1 canonical and 1 redirect. Not in the list: 2 more links from 1 page, to a URL that redirects here.');
    await show(HUB, 'links-out', ready);
    expect(rows('.tbl-links')[0]).toEqual(['To', 'Anchor text', 'Where', 'Rel', 'Kind', 'Status']);
    expect(listed()).toEqual([
      ['https://panel.test/b↗', 'Beta', 'Content', 'followed', 'Text', '200'], ['https://panel.test/a↗', 'alpha', 'Navigation', 'nofollow', 'Text', '200'], ['https://panel.test/gone↗', 'Gone', 'Content', 'followed', 'Text', '404 Broken'],
      ['https://other.test/x↗', 'Zed', 'Content', 'sponsored', 'Text', '403 Not verifiedAnswers bots with a 403'], ['https://other.test/y↗', 'image without alt text', 'Content', 'ugc', 'Image', 'Not checked'],
      ['https://panel.test/old↗redirects to https://panel.test/hub', 'Old address', 'Content', 'followed', 'Text', '200'], ['https://closed.test/↗', 'Dead', 'Content', 'followed', 'Text', 'Brokenits domain does not resolve'], ['https://panel.test/canon↗', '–', '–', 'followed', 'Canonical', 'Not checked'],
    ]);
    expect(rowsOf().filter((row) => row.querySelector<HTMLElement>('.figure')!.style.color === 'var(--color-fail)').map((row) => clean(row.children[1]))).toEqual(['Gone', 'Dead']);
    expect(said()).toContain('7 links to 7 addresses: 4 on this site, 3 on others. 1 is nofollow. 1 redirect, 1 could not be verified, 1 was not checked. It names another address as its canonical. The list has all 8: 7 links and 1 canonical.');
  });

  it('lead to a page of the audit in the panel, and to any address on its site', async () => {
    await show(HUB, 'links-out', ready);
    const cell = (at: number) => [...document.querySelectorAll('.tbl-links tbody tr')][at]!.firstElementChild!;
    expect([...cell(3).querySelectorAll('a')].map((a) => [a.getAttribute('href'), a.target])).toEqual([['https://other.test/x', '_blank']]);
    const inside = cell(1).querySelector('a')!;
    expect(new URL(inside.getAttribute('href')!, S).searchParams.get('page')).toBe(A);
    await click(inside);
    await until(() => text('#panel-title') === 'A page');
    // Another page opens anew, not at the links of the one before
    expect([here().get('page'), here().has('section')]).toEqual([A, false]);
  });

  type Filter = [direction: 'in' | 'out', label: string, value: string, key: string, rows: string[]];
  it.each<Filter>([
    ['in', 'Rel', 'followed', 'l.rel', only(INCOMING, 0, 1, 2, 3, 6)], ['in', 'Rel', 'nofollow', 'l.rel', only(INCOMING, 5)], ['in', 'Rel', 'sponsored', 'l.rel', only(INCOMING, 4)],
    ['in', 'Kind of link', 'link', 'l.type', only(INCOMING, 0, 2, 4, 5)], ['in', 'Kind of link', 'image', 'l.type', only(INCOMING, 1)], ['in', 'Kind of link', 'canonical', 'l.type', only(INCOMING, 3)], ['in', 'Kind of link', 'redirect', 'l.type', only(INCOMING, 6)],
    ['in', 'Place on the page', 'navigation', 'l.place', only(INCOMING, 5)], ['in', 'Place on the page', 'content', 'l.place', only(INCOMING, 0, 1, 2, 3, 4, 6)],
    ['in', 'Status of the page it is on', '4xx', 'l.status', only(INCOMING, 5)], ['in', 'Status of the page it is on', '3xx', 'l.status', only(INCOMING, 6)], ['in', 'Status of the page it is on', '2xx', 'l.status', only(INCOMING, 0, 1, 2, 3, 4)],
    ['out', 'Where it leads', 'internal', 'l.scope', only(OUTGOING, 0, 1, 2, 5, 7)], ['out', 'Where it leads', 'external', 'l.scope', only(OUTGOING, 3, 4, 6)],
    ['out', 'What came of the check', 'ok', 'l.check', only(OUTGOING, 0, 1, 5)], ['out', 'What came of the check', 'broken', 'l.check', only(OUTGOING, 2, 6)], ['out', 'What came of the check', 'unverified', 'l.check', only(OUTGOING, 3)],
    ['out', 'What came of the check', 'not-checked', 'l.check', only(OUTGOING, 4, 7)], ['out', 'What came of the check', 'redirect', 'l.check', only(OUTGOING, 5)],
    ['out', 'Rel', 'ugc', 'l.rel', only(OUTGOING, 4)], ['out', 'Status of the linked address', '4xx', 'l.status', only(OUTGOING, 2, 3)],
  ])('links %s are narrowed by "%s": %s, on the screen, in the link to it and in the file', async (direction, label, value, key, expected) => {
    await show(HUB, `links-${direction}`, ready, { 'l.from': '0' });
    await choose(select(label), value);
    await until(() => listed().length === expected.length);
    expect(names()).toEqual(expected);
    expect([here().get(key), here().has('l.from')]).toEqual([value, false]);
    expect(said()).toContain(` ${expected.length} ${expected.length === 1 ? 'matches' : 'match'} these filters.`);
    await open(window.location.pathname + window.location.search);
    await until(() => listed().length === expected.length);
    expect([names(), select(label).value]).toEqual([expected, value]);
    const file = await exported(EXPORT);
    const other = csvColumn(file, direction === 'in' ? 'Source URL' : 'Target URL');
    expect(other.map((url) => url.replace(S, '/'))).toEqual(expected.map((one) => one.split(' ')[0]));
    await choose(select(label), '');
    await until(() => listed().length === (direction === 'in' ? 7 : 8));
    expect(here().has(key)).toBe(false);
  });

  const SORTED: Record<string, Record<string, number[]>> = {
    in: { url: [0, 1, 2, 3, 4, 5, 6], '-url': [6, 5, 3, 4, 1, 2, 0], anchor: [5, 0, 2, 4, 1, 3, 6], '-anchor': [4, 2, 0, 5, 1, 3, 6], type: [0, 2, 4, 5, 1, 3, 6], '-type': [6, 3, 1, 0, 2, 4, 5], status: [0, 1, 2, 3, 4, 6, 5], '-status': [5, 6, 0, 1, 2, 3, 4] },
    out: { url: [6, 3, 4, 1, 0, 7, 2, 5], '-url': [5, 2, 7, 0, 1, 4, 3, 6], anchor: [1, 0, 6, 2, 5, 3, 4, 7], '-anchor': [3, 5, 2, 6, 0, 1, 4, 7], type: [0, 1, 2, 3, 5, 6, 4, 7], '-type': [7, 4, 0, 1, 2, 3, 5, 6], status: [0, 1, 5, 3, 2, 4, 6, 7], '-status': [2, 3, 0, 1, 5, 4, 6, 7] },
  };
  it.each([['in', 'From page', 'url'], ['in', 'Anchor text', 'anchor'], ['in', 'Kind', 'type'], ['in', 'Status', 'status'], ['out', 'To', 'url'], ['out', 'Anchor text', 'anchor'], ['out', 'Kind', 'type'], ['out', 'Status', 'status']] as const)(
    'links %s are sorted by "%s" up, down and back, on the screen and in the files of both apps', async (direction, label, name) => {
      const all = direction === 'in' ? INCOMING : OUTGOING;
      await show(HUB, `links-${direction}`, ready);
      const head = () => [...document.querySelectorAll<HTMLElement>('.tbl-links th')].find((one) => clean(one)!.replace(/[↑↓]/, '') === label)!;
      for (const [sort, sign, said] of [[name, '↑', 'ascending'], [`-${name}`, '↓', 'descending']] as const) {
        await click(head().querySelector('button')!);
        const expected = only(all, ...SORTED[direction]![sort]!);
        await until(() => here().get('l.sort') === sort && names().join() === expected.join(), `${sort}: ${expected.join()}`);
        expect([clean(head()), head().getAttribute('aria-sort'), document.querySelectorAll('.tbl-links [aria-sort]').length]).toEqual([`${label}${sign}`, said, 1]);
        for (const [, save] of surfaces(db)) {
          const file = await save(EXPORT);
          expect(csvColumn(file, direction === 'in' ? 'Source URL' : 'Target URL').map((url) => url.replace(S, '/'))).toEqual(expected.map((one) => one.split(' ')[0]));
        }
      }
      await click(head().querySelector('button')!);
      await until(() => names().join() === all.join());
      expect([here().has('l.sort'), head().hasAttribute('aria-sort')]).toEqual([false, false]);
    });

  it('are searched by address and by anchor, and by nothing else', async () => {
    const field = () => $<HTMLInputElement>('input[aria-label="Find links by URL or anchor text"]')!;
    for (const [direction, words, expected] of [['in', 'HUB', only(INCOMING, 0, 2, 5)], ['in', '/b', only(INCOMING, 1, 2)], ['out', 'zed', only(OUTGOING, 3)], ['out', 'closed.', only(OUTGOING, 6)]] as const) {
      await show(HUB, `links-${direction}`, ready, { 'l.from': '0' });
      await type(field(), words);
      await until(() => listed().length === expected.length);
      expect([names(), here().get('l.q'), here().has('l.from')]).toEqual([expected, words, false]);
      for (const [, save] of surfaces(db)) expect(csvColumn(await save(EXPORT), 'Anchor text')).toHaveLength(expected.length);
    }
  });

  it('keep every filter at once in the files of both apps, which have every column', async () => {
    await show(HUB, 'links-out', ready, { 'l.scope': 'internal', 'l.check': 'ok', 'l.rel': 'nofollow', 'l.type': 'link', 'l.place': 'navigation', 'l.status': '200', 'l.q': 'alpha', 'l.sort': '-url', 'l.self': '1' });
    expect(names()).toEqual(only(OUTGOING, 1));
    for (const [, save] of surfaces(db)) {
      expect((await save(EXPORT)).replace(/^\uFEFF/, '').trimEnd().split('\r\n')).toEqual([
        'Source URL,Source status,Source redirects to,Target URL,Internal,Check,Target status,Target redirects to,Reason,Anchor text,Type,Nofollow,Sponsored,UGC,Placement',
        `${HUB},200,,${A},yes,ok,200,,,alpha,link,yes,no,no,navigation`,
      ]);
    }
    expect(offered()).toBe(`links-out-${NOW}.csv`);
    // Where a target leads to, and why one is broken, each in its own column
    await show(HUB, 'links-out', ready);
    for (const [, save] of surfaces(db)) {
      const file = await save(EXPORT);
      expect([csvColumn(file, 'Target redirects to'), csvColumn(file, 'Reason')]).toEqual([['', '', '', '', '', HUB, '', ''], ['', '', 'HTTP 404', 'Answers bots with a 403', '', '', 'its domain does not resolve', '']]);
    }
    await open(address(HUB, 'links-out', { 'l.scope': 'internal', 'l.check': 'ok', 'l.rel': 'nofollow', 'l.type': 'link', 'l.place': 'navigation', 'l.status': '200', 'l.q': 'alpha', 'l.sort': '-url', 'l.self': '1' }));
    await until(ready);
    // On a phone the button that opens the filters says how many there are; the search beside it is seen
    expect(clean([...document.querySelectorAll('.panel-content button')].find((one) => one.textContent!.startsWith('Filters')))).toBe('Filters7');
  });

  it('are saved for each spreadsheet, under a name that says which links of which audit', async () => {
    for (const direction of ['in', 'out']) {
      for (const [format, sign, ending] of [['CSV', ',', 'csv'], ['CSV for Excel in Turkish', ';', 'csv'], ['Tab-separated', '\t', 'tsv']] as const) {
        await show(HUB, `links-${direction}`, ready);
        for (const [, save] of surfaces(db)) expect((await save(EXPORT, format)).replace(/^\uFEFF/, '').split(sign).slice(0, 2)).toEqual(['Source URL', 'Source status']);
        expect(offered()).toBe(`links-${direction}-${NOW}.${ending}`);
      }
    }
  });

  it('are listed again when the filters are taken away, by the button and from an empty list', async () => {
    await show(HUB, 'links-out', () => control('Clear filters', content()), { 'l.scope': 'external', 'l.check': 'broken', 'l.rel': 'followed', 'l.type': 'link', 'l.place': 'content', 'l.status': '5xx', 'l.q': 'dead', 'l.sort': 'url', 'l.self': '1' });
    expect(said()).toContain('No link matches these filters.');
    const buttons = [...content().querySelectorAll('button')].filter((one) => clean(one) === 'Clear filters');
    expect(buttons).toHaveLength(2);
    await click(buttons[1]!);
    await until(() => listed().length === 10);
    // What is not a filter stays
    expect([...here().keys()].filter((key) => key.startsWith('l.')).sort()).toEqual(['l.self', 'l.sort']);
    expect(control('Clear filters', content())).toBeUndefined();
    await click(control('Broken 2', content())!);
    await until(() => listed().length === 2);
    await click(control('Clear filters', content())!);
    await until(() => listed().length === 10);
  });

  it('have the links of the page to itself on request, and every number then has them', async () => {
    for (const [direction, before, after, sentence, count] of [
      ['in', 7, 9, 'The list has all 9: 5 links, 1 canonical, 1 redirect and 2 links to itself.', '7'],
      ['out', 8, 10, 'The list has all 10: 7 links, 1 canonical and 2 links to itself.', '8'],
    ] as const) {
      // With the number in the menu, which is a read of its own
      await show(HUB, `links-${direction}`, () => ready() && tabs()['Links in'] !== null);
      const box = () => [...content().querySelectorAll('label')].find((one) => one.querySelector('[type=checkbox]'))!;
      expect([clean(box()), box().querySelector('input')!.checked, listed().length]).toEqual(['With 2 to itself', false, before]);
      await click(box().querySelector('input')!);
      await until(() => listed().length === after);
      expect([here().get('l.self'), box().querySelector('input')!.checked]).toEqual(['1', true]);
      expect(said()).toContain(sentence);
      if (direction === 'out') expect([control('All 10', content()), control('Broken 2', content())]).not.toContain(undefined);
      for (const [, save] of surfaces(db)) expect(csvColumn(await save(EXPORT), 'Target URL')).toHaveLength(after);
      // The menu counts what other pages have to do with this one
      expect(tabs()[direction === 'in' ? 'Links in' : 'Links out']).toBe(count);
      await click(box().querySelector('input')!);
      await until(() => listed().length === before);
      expect(here().has('l.self')).toBe(false);
    }
  });

  it('go on a hundred at a time, in their order, and say when they end before a place', async () => {
    const range = () => clean(content().querySelector('.pager-range'));
    await show(MANY, 'links-out', () => range() === '1–100 of 250');
    const numbers = () => listed().map(([, anchor]) => Number(anchor!.replace('Number ', '')));
    expect([numbers()[0], numbers().at(-1), numbers().length]).toEqual([249, 150, 100]);
    await click(control('Next', content())!);
    await until(() => range() === '101–200 of 250' && numbers()[0] === 149);
    expect([here().get('l.from'), here().has('from'), numbers().at(-1)]).toEqual(['100', false, 50]);
    await open(window.location.pathname + window.location.search);
    await until(() => range() === '101–200 of 250');
    const field = content().querySelector<HTMLInputElement>('input[name=page]')!;
    expect([field.value, field.getAttribute('aria-label')]).toEqual(['2', 'Page, of 3']);
    await act(async () => ((field.value = '3'), field.form!.requestSubmit()));
    await until(() => range() === '201–250 of 250');
    expect([control('Next', content()) as HTMLButtonElement].map((one) => one.disabled)).toEqual([true]);
    await click(control('Previous', content())!);
    await until(() => range() === '101–200 of 250' && numbers()[0] === 149);
    expect(here().get('l.from')).toBe('100');
    // Another order starts at its first
    await click([...document.querySelectorAll<HTMLElement>('.tbl-links th button')][1]!);
    await until(() => range() === '1–100 of 250' && numbers()[0] === 0);
    expect(here().has('l.from')).toBe(false);
    for (const [, save] of surfaces(db)) expect(csvColumn(await save(EXPORT), 'Anchor text')).toHaveLength(250);
    await open(address(MANY, 'links-out', { 'l.from': '900', 'l.sort': 'url' }));
    await until(() => said().includes('The list ends before this place.'));
    await click(control('Go to its start', content())!);
    await until(() => range() === '1–100 of 250');
    expect([here().has('l.from'), here().get('l.sort')]).toEqual([false, 'url']);
  });

  it('do not go to a number left in the field when a filter beside it is pressed', async () => {
    const range = () => clean(content().querySelector('.pager-range'));
    await show(MANY, 'links-out', () => range() === '1–100 of 250');
    const field = content().querySelector<HTMLInputElement>('input[name=page]')!;
    const places: Array<string | null> = [];
    const went = vi.spyOn(window.history, 'replaceState').mockImplementation(function (this: History, state, unused, to) {
      places.push(new URL(String(to), S).searchParams.get('l.from'));
      return History.prototype.replaceState.call(window.history, state, unused, to);
    });
    try {
      await act(async () => (field.focus(), (field.value = '3')));
      await click([...content().querySelectorAll('label')].find((one) => clean(one) === 'With 1 to itself')!);
      await until(() => range() === '1–100 of 251');
    } finally {
      went.mockRestore();
    }
    expect([places.length > 0, places.filter(Boolean)]).toEqual([true, []]);
  });

  it('say of a page without any what is known', async () => {
    await show(ERR, 'links-in', () => said().includes('No other page'));
    expect(said()).toContain('No other page of this crawl links here.');
    expect(document.querySelector('.tbl-links')).toBeNull();
    // An audit without a list says so, and what the crawl counted
    await open(address(HUB, 'links-in', {}, BEFORE));
    await until(() => said().includes('The crawl counted'));
    expect(said()).toBe('Link list not stored for this audit: its pages could not be written while it ran, or it was imported without them. Audit the site again to get one.The crawl counted 4 pages of the site linking here.');
    await open(address(HUB, 'links-out', {}, BEFORE));
    await until(() => said().includes('The crawl counted'));
    expect(said()).toContain('The crawl counted 1 page of the site linked from here, and 3 links to other sites.');
  });
});

describe('Images', () => {
  const listed = () => rows('.panel-content tbody');
  const total = 'All 208';

  it('lists what the HTML has, with its text, size and loading, and says what is not in the list', async () => {
    await show(HUB, 'images', () => $('.tbl-links'));
    expect(listed().slice(0, 4)).toEqual([
      ['https://panel.test/one.png↗', 'A red shoe', '640 × 480', 'eager'], ['https://panel.test/two.png↗', 'No alt attribute', 'not set', 'lazy'], ['https://panel.test/three.png↗', 'empty (decorative)', '20 × ?', 'eager'], ['https://panel.test/tile-0.jpg↗', 'Tile 0', 'not set', 'eager'],
    ]);
    expect(said()).toContain('208 images in the HTML the server sent. 1 more has its data in the HTML itself, and is not listed.');
    expect(listed()).toHaveLength(200);
    await click(control('Show all 208')!);
    expect(listed()).toHaveLength(208);
    expect(control('Show all 208')).toBeUndefined();
  });

  it('can be narrowed to those without an alt attribute, and searched by address and text', async () => {
    await show(HUB, 'images', () => $('.tbl-links'));
    const pressed = () => [...document.querySelectorAll('[aria-label="Which images"] [aria-pressed=true]')].map(clean);
    expect(pressed()).toEqual([total]);
    await click(control('No alt attribute 1')!);
    expect([listed().map(([url]) => url), pressed()]).toEqual([['https://panel.test/two.png↗'], ['No alt attribute 1']]);
    const field = $<HTMLInputElement>('input[aria-label="Find images by URL or alt text"]')!;
    await type(field, 'shoe');
    await until(() => said().includes('No image matches.'));
    await click(control(total)!);
    expect(listed().map(([, alt]) => alt)).toEqual(['A red shoe']);
    await type(field, ' TILE-20');
    await until(() => listed().length === 6);
    expect(listed()[0]![1]).toBe('Tile 20');
  });

  it.each([
    [A, 'This page has no images in its HTML.'],
    [LEAD, `Images are read from the page's stored HTML. Audit ${'{NOW}'} has no HTML of ${LEAD}. Audit the site again with page HTML stored to see them here.The audit counted 0 images on this page.`],
  ])('says why there are none: %s', async (url, words) => {
    await show(url, 'images', () => !said().includes('Reading'));
    expect(said()).toBe(words.replace('{NOW}', NOW));
    // The menu says so before it is opened, and the way to have it is a press away
    const marked = [...document.querySelectorAll('.panel-tab')].filter((tab) => tab.textContent!.includes('HTML is not stored')).map((tab) => tab.firstElementChild!.textContent);
    expect(marked).toEqual(url === LEAD ? ['Images', 'Structured data', 'Source'] : []);
    if (url === LEAD) {
      await click(linkTo('Audit the site again')!);
      await until(() => window.location.pathname === '/run');
      expect([here().get('url'), here().get('again')]).toEqual([S, NOW]);
    }
  });
});

it('Structured data has every item with its type, format and properties, and what is wrong with it', async () => {
  await show(HUB, 'structured-data', () => content().querySelectorAll('.schema-item').length > 0);
  const items = [...content().querySelectorAll('.schema-item')].map(clean);
  expect(said()).toMatch(/^All 3With a problem 2All issues 3Schema\.org 1Google 1Copy as JSON3 items in the HTML the server sent\./);
  expect(items).toHaveLength(3);
  expect(items[0]).toMatch(/^Product and ThingJSON-LD2 issues.*Error: Google needs one of these for the "Product snippet" result\. GooglenameShoeprice5Warning: schema\.org lists price for .*As written\{ "@context"/);
  expect(items[1]).toMatch(/^A script that cannot be readJSON-LD1 issue.*Error: Not valid JSON: .*As written\{ "@type": "Broken", \}$/);
  expect(items[2]).toBe('PersonMicrodataNo issues');
  // The menu has the shape of the worst of them, on every section
  await show(HUB, 'images', () => $('.panel-tab [title="Has errors"]'));
  expect(clean($('.panel-tab [title="Has errors"]')!.closest('.panel-tab'))).toBe('Structured datahas errors, 3');
  await show(HUB, 'structured-data', () => control('With a problem 2'));
  await click(control('With a problem 2')!);
  await until(() => content().querySelectorAll('.schema-item').length === 2);
  await show(A, 'structured-data', () => said().includes('no structured data'));
  expect(said()).toBe('This page has no structured data in its HTML: no JSON-LD, no microdata and no RDFa.');
  await show(LEAD, 'structured-data', () => said().includes('blocks are read'));
});

it('Measurements has every number in its group, beside the limit it is held to and what the check said', async () => {
  await show(HUB, 'measurements', () => table('Measurements').length > 0);
  expect(table('Measurements')).toEqual([
    ['Page', 'Value', 'Limit'], ['Redirects followed', '0', ''],
    ['Content', ''], ['Words of main content', '250', '300 or moreWarning'], ['Images', '209', ''], ['JSON-LD blocks', '2', ''], ['Words in the title', '1', '3 or moreFails'], ['Flesch reading ease (English pages)', '60', ''],
    ['Links and URL', ''], ['Clicks from the start page', '2', 'up to 3'], ['Pages of the site that link here, each once', '4', ''], ['Pages of the site it links to', '1', ''], ['Links to other sites', '3', ''],
    ['Speed', ''], ['Largest Contentful Paint', '3,000 ms', 'under 2,500 ms'], ['Cumulative Layout Shift', '0.05', 'under 0.1'], ['Response time', '950 ms', 'up to 800 msWarning'],
    ['Size and structure', ''], ['DOM nodes', '900', 'up to 800Warning'], ['HTML size, uncompressed', '8.8 KB', 'up to 1,536 KB'],
    ['In the browser', ''], ['Uncaught JavaScript errors', '0', ''],
  ]);
});

describe('History', () => {
  it('has the page in every audit of the site, and the way to each', async () => {
    await show(HUB, 'history', () => block('History of this page'));
    expect(table("The page in the site's audits")).toEqual([
      ['Audit', 'Status', 'Fails', 'Warnings', 'Advisory', 'Title', 'Indexability', 'Words', 'Response', 'LCP'],
      [`${day(18)}Changes sinceSource`, '200', '0', '0', '0', 'Hub, later', 'Canonical elsewhere', '250', '950 ms', '3,000 ms'],
      [`${day(16)}this audit`, '200', '3', '4', '2', 'Hub', 'Canonical elsewhere', '250', '950 ms', '3,000 ms'],
      [day(14), 'Not crawled in this audit'],
      [`${day(12)}Changes sinceSource`, '200', '2', '3', '2', 'Old hub', 'Indexable', '400', '420 ms', '1,200 ms'],
      [`${day(10)}Changes since`, '404', '1', '0', '0', 'none', 'Error', '12', '1,100 ms', '–'],
    ]);
    expect(clean(block('History of this page')!.querySelector('p'))).toBe("The site's last 5 completed audits. Fails and warnings are the scored ones; advisory results are counted beside them.");
    const row = [...content().querySelectorAll('tbody tr')];
    expect(row.map((one) => one.getAttribute('aria-current'))).toEqual([null, 'true', null, null, null]);
    expect(leads(linkTo('Changes since', row[3]))).toEqual({ section: 'changes', against: BEFORE });
    expect(leads(linkTo('Source', row[3]))).toEqual({ section: 'source', against: BEFORE });
    const other = new URL(row[3]!.querySelector('a')!.getAttribute('href')!, S);
    expect([other.pathname, other.searchParams.get('page')]).toEqual([`/audits/${BEFORE}/pages`, HUB]);
    expect((row[4]!.children[1] as HTMLElement).style.color).toBe('var(--color-fail)');
  });

  it('calls a redirect one, and says when there is no other audit', async () => {
    await show(OLD, 'history', () => block('History of this page'));
    expect(table("The page in the site's audits")[2]).toEqual([`${day(16)}this audit`, '301', '0', '0', '0', 'Hub', 'Redirect', '400', '100 ms', '–']);
    const alone = store(db, { site: 'https://alone.test/', day: 5, pages: [['https://alone.test/']], rules: outcomes({ core: { 'core-title-length': [['https://alone.test/', 'pass']] } }) });
    await open(address('https://alone.test/', 'history', {}, alone));
    await until(() => said().includes('only completed audit'));
    expect(said()).toContain('This is the only completed audit of the site. Audit it again to see how the page changes.');
    await open(address('https://alone.test/', 'changes', {}, alone));
    await until(() => said().includes('no earlier audit'));
  });
});

describe('Source', () => {
  const about = () => clean($('.src-about'));
  const pane = () => clean($('.src-scroll'))!;
  const status = (within: string) => clean($(`${within} [role=status]`));
  const at = (more: Record<string, string> = {}) => address(HUB, 'source', more);
  /** The panel's part of the address that says how the source is shown */
  const shown = () => Object.fromEntries([...here()].filter(([key]) => !['page', 'section'].includes(key)));
  const TEXT = '2 blocks of text changed, 208 added. 29 the same.';
  const tabOn = () => clean($('.src [role=tab][aria-selected=true]'));

  it('sets the text beside that of the audit before, with the date over each side', async () => {
    await open(at());
    await until(about);
    expect(about()).toContain(TEXT);
    const heads = [...document.querySelectorAll('.src-head > div')];
    expect(heads.map((one) => [clean(one)!.replace(/, \d{4}/, ''), one.querySelector('b')!.title])).toEqual([['−Nov 12 before', day(12)], ['+Nov 16 after', day(16)]]);
    expect(pane()).toContain('−Removed: Line 4 thenp+Added: Line 4 now');
    expect(status('.src-steps')).toBe('Change 1 of 3');
  });

  it.each<[string, Record<string, string>, string, string, string]>([
    ['HTML', { source: 'html' }, 'HTML', '2 lines changed, 214 added. 38 the same.', '9−Removed: <p>Line 4 then</p>'],
    ['the rendered page, with why it stands alone', { source: 'rendered' }, 'Rendered HTML', `The rendered page was not stored with the audit of ${day(12)}. It is stored on audits that open pages in a browser. Compare the HTML, or choose another audit.The version of ${day(16)}: 40 rows`, '<h1>The hub, run</h1>'],
    ['the text of the rendered page', { document: 'rendered' }, 'Rendered HTML', '31 blocks of text', 'h1The hub, runpLine 0'],
    ['one version alone', { against: 'none' }, 'Page text', '239 blocks of text · ', 'h1The hubpLine 0'],
    ['a later audit, which is then the one after', { against: 'LATER' }, 'Page text', '2 blocks of text changed, 208 removed. 29 the same.', 'Removed: Line 4 nowp+Added: Line 4 later'],
    ['an audit without it, and why', { against: 'GAP' }, 'Page text', `No HTML was stored with the audit of ${day(14)}. Choose another audit under Compare with.The version of ${day(16)}: 239 blocks of text`, 'h1The hubpLine 0'],
  ])('opens from its address at %s', async (_what, more, tab, words, rows) => {
    const against = { LATER, GAP }[more['against'] ?? ''];
    await open(at({ ...more, ...(against && { against }) }));
    await until(() => about()?.includes(words) && $('.src-scroll'));
    expect(tabOn()).toBe(tab);
    expect(pane()).toContain(rows);
  });

  it('keeps in the address what is shown: which view, against what, and the rendered page as source or as text', async () => {
    await open(at());
    await until(about);
    const go = async (name: string, expected: Record<string, string>, words: string) => {
      await click(control(name, $('.src')!)!);
      await until(() => about()?.includes(words), `${name}: ${words}`);
      expect([name, shown()]).toEqual([name, expected]);
    };
    await go('HTML', { source: 'html', against: BEFORE }, '2 lines changed');
    await go('Rendered HTML', { source: 'rendered', against: BEFORE }, '40 rows');
    await go('Text', { document: 'rendered', against: BEFORE }, '31 blocks');
    await go('Source', { source: 'rendered', against: BEFORE }, '40 rows');
    await go('Page text', { against: BEFORE }, TEXT);
    await go('Stop comparing', { against: 'none' }, '239 blocks');
    expect([control('Stop comparing'), $('.src-steps')]).toEqual([undefined, null]);
    await click(control('Compare with another crawl')!);
    expect([...document.querySelectorAll('[role^=menuitem]')].map(clean)).toEqual([`${day(18)}${LATER}`, `${day(12)}${BEFORE}`]);
    await click([...document.querySelectorAll<HTMLElement>('[role^=menuitem]')][0]!);
    await until(() => about()?.includes('208 removed'));
    expect(shown()).toEqual({ against: LATER });
    // What the button shows is within its name, for whoever says it aloud
    expect(comparing(18)!.getAttribute('aria-label')).toContain(clean(comparing(18)!));
    await click(comparing(18)!);
    expect([...document.querySelectorAll('[role^=menuitem]')].map((one) => one.getAttribute('aria-checked'))).toEqual(['true', 'false']);
  });

  it('goes through its views with the arrow keys', async () => {
    await open(at({ against: 'none' }));
    await until(about);
    for (const [key, tab] of [['ArrowLeft', 'Rendered HTML'], ['ArrowRight', 'Page text'], ['ArrowRight', 'HTML'], ['Home', 'Page text'], ['End', 'Rendered HTML']] as const) {
      await press(key, $('.src [role=tab][aria-selected=true]')!);
      await until(() => tabOn() === tab);
      expect(clean(document.activeElement)).toBe(tab);
    }
  });

  it('counts what a build changes by itself, and shows it on request', async () => {
    await open(at({ source: 'html' }));
    await until(about);
    expect(about()).toContain('2 differences in 2 lines hidden as build noise: hashed file names 1, spacing and order of attributes 1. Show everything');
    expect(pane()).not.toContain('a8Fq71Zp');
    await click(control('Show everything')!);
    await until(() => about()!.includes('3 lines changed, 215 added, 1 removed. 36 the same.'));
    expect([shown(), pane().includes('main-a8Fq71Zp.js'), status('.src-steps')]).toEqual([{ source: 'html', raw: '1' }, true, 'Change 1 of 4']);
    await click(control('Hide build noise')!);
    await until(() => about()!.includes('2 lines changed, 214 added.'));
    expect(shown()).toEqual({ source: 'html' });
  });

  it('finds words in the whole page, goes through them, and can show only the lines that have them', async () => {
    await open(at());
    await until(about);
    const field = $<HTMLInputElement>('.src-search input')!;
    await type(field, 'LINE 2');
    await until(() => status('.src-search')?.startsWith('1 of'));
    expect([status('.src-search'), here().get('find')]).toEqual(['1 of 12', 'LINE 2']);
    expect(about()).toContain('12 matches in 11 blocks of text. Show only these');
    await click(control('Next match')!);
    expect(status('.src-search')).toBe('2 of 12');
    await press('Enter', field);
    expect(status('.src-search')).toBe('3 of 12');
    await act(async () => void field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true, cancelable: true })));
    expect(status('.src-search')).toBe('2 of 12');
    for (let i = 0; i < 2; i++) await click(control('Previous match')!);
    // Round the start
    expect(status('.src-search')).toBe('12 of 12');
    await click(control('Show only these')!);
    const lines = () => [...document.querySelectorAll('.src-row')].map((row) => clean(row)!.match(/Line \d+/)?.[0]);
    expect(new Set(lines())).toEqual(new Set(['Line 2', ...Array.from({ length: 10 }, (_, i) => `Line ${20 + i}`)]));
    expect(document.querySelector('.src-fold')).toBeNull();
    await click(control('Show the lines around them')!);
    expect(lines()).toContain('Line 5');
    await type(field, 'nowhere');
    await until(() => status('.src-search') === 'No match');
    expect((control('Next match') as HTMLButtonElement).disabled).toBe(true);
    await press('Escape', field);
    await until(() => !here().has('find'));
    expect([field.value, Boolean($('.page-panel'))]).toEqual(['', true]);
    await open(at({ find: 'line 2' }));
    await until(() => status('.src-search') === '1 of 12');
  });

  it('steps through the changes and round, and unfolds what did not change', async () => {
    await open(at());
    await until(about);
    const step = async (name: string) => (await click(control(name)!), [status('.src-steps'), clean($('.src-row.is-now'))]);
    expect(await step('Next change')).toEqual(['Change 2 of 3', expect.stringContaining('Line 20 then')]);
    expect(await step('Previous change')).toEqual(['Change 1 of 3', expect.stringContaining('Line 4 then')]);
    expect((await step('Previous change'))[0]).toBe('Change 3 of 3');
    const folds = () => [...document.querySelectorAll('.src-fold')].map(clean);
    expect(folds()).toEqual(['Show 2 unchanged blocks of text', 'Show 9 unchanged blocks of text', 'Show 3 unchanged blocks of text']);
    await click(control('Show 9 unchanged blocks of text')!);
    expect([folds().length, pane().includes('Line 12')]).toEqual([2, true]);
    await click(control('Fold what did not change')!);
    expect(folds()).toHaveLength(3);
    await click(control('Show the whole page')!);
    expect(folds()).toEqual([]);
    await click(control('Fold what did not change')!);
    expect(folds()).toHaveLength(3);
  });

  it('is set against the last audit before that has the HTML, and not the first', async () => {
    await open(address(HUB, 'source', {}, LATER));
    await until(about);
    expect(comparing(16)).toBeTruthy();
  });

  it('says so when the HTML could not be copied', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('refused')) }, configurable: true });
    await open(at({ against: 'none' }));
    await until(about);
    await click(control('Copy the whole HTML')!);
    await until(() => control('Copy failed'));
    expect(control('Copied')).toBeUndefined();
  });

  it('copies the whole HTML of the page, or of either side', async () => {
    const writeText = vi.fn(async (_text: string) => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await open(at({ against: 'none' }));
    await until(about);
    await click(control('Copy the whole HTML')!);
    await until(() => control('Copied'));
    expect(writeText.mock.calls.at(-1)![0]).toMatch(/^<!doctype html>[\s\S]*Line 4 now[\s\S]*<\/html>$/);
    await open(at());
    await until(about);
    for (const [side, words] of [[0, 'Line 4 then'], [1, 'Line 4 now']] as const) {
      await click(await until(() => control('Copy the whole HTML')));
      const items = [...document.querySelectorAll<HTMLElement>('[role=menuitem]')];
      expect(items.map(clean)).toEqual([`Before, ${day(12)}`, `After, ${day(16)}`]);
      const before = writeText.mock.calls.length;
      await click(items[side]!);
      await until(() => writeText.mock.calls.length > before);
      expect(writeText.mock.calls.at(-1)![0]).toContain(words);
    }
  });

  it('says why there is no source, and that there is nothing to compare it with', async () => {
    await show(LEAD, 'source', () => said().includes('not stored'));
    expect(said()).toContain('Rendered HTMLnot stored');
    expect(said()).toContain('No other audit has this page’s HTML to compare with');
    expect(clean($('.src-word-pane'))).toBe(`There is no HTML of this page from the audit of ${day(16)}: it did not answer with a page, or storing stopped before it. What the checks found is still there. Audit the page again to store its HTML.`);
  });
});

it('a read that failed says so where its answer would be, and can be tried again', async () => {
  const reads: Array<[string, RegExp, string]> = [
    ['overview', /\/page\?/, 'The page'], ['changes', /page\/compare|\/compare/, 'The changes'], ['links-in', /\/links\?/, 'The links'], ['images', /contents/, 'The images'], ['structured-data', /contents/, 'The structured data'],
  ];
  for (const [section, path, what] of reads) {
    failing.path = path;
    try {
      await show(HUB, section, () => $('.panel-content [role=alert]'));
      expect(clean($('.panel-content [role=alert]'))).toBe(`${what} could not be read: database is locked Try again`);
    } finally {
      failing.path = null;
    }
    await click(control('Try again', content())!);
    await until(() => !$('.panel-content [role=alert]') && !said().includes('Reading'));
  }
});

it('a page this audit does not have says so, and leads to the audit that has it', async () => {
  await open(address(HUB, undefined, {}, GAP));
  await until(() => block('Not in this audit'));
  expect(clean(block('Not in this audit'))).toContain(`This audit did not request ${HUB}, or is not stored any more. A crawl leaves out what its page limit, robots.txt or its exclude patterns stop it from reaching`);
  expect(document.querySelector('.panel-tab')).toBeNull();
  await open(address(HUB, undefined, { against: BEFORE }, GAP));
  const link = await until(() => linkTo('Look for it in the other audit'));
  expect([new URL(link.getAttribute('href')!, S).pathname, $('.panel-tab[aria-current]')!.textContent]).toEqual([`/audits/${BEFORE}/pages`, 'Changes']);
});

it('passes over with Tab what of the list is under the panel, for as long as it is beside the list', async () => {
  const real = Element.prototype.getBoundingClientRect;
  const rects = Element.prototype.getClientRects;
  const box = (left: number, right: number) => ({ left, right, top: 0, bottom: 9, width: right - left, height: 9 }) as DOMRect;
  Element.prototype.getBoundingClientRect = function () {
    return this.classList.contains('page-panel') ? box(400, 1440) : this.id === 'under' ? box(600, 700) : box(0, 100);
  };
  Element.prototype.getClientRects = () => [box(0, 1)] as never;
  try {
    await open(address(HUB, 'overview'));
    await until(() => $('.panel-content'));
    const under = Object.assign(document.createElement('button'), { id: 'under' });
    $('#screen')!.append(under);
    const tab = () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }));
      under.focus();
      return document.activeElement!;
    };
    expect($('.page-panel')!.contains(tab())).toBe(true);
    await click(control('Expand to the whole window')!);
    // Then the whole list is out of reach, and nothing is left to pass over
    expect($('#screen')!.hasAttribute('inert')).toBe(true);
    expect(tab().id).toBe('under');
  } finally {
    Object.assign(Element.prototype, { getBoundingClientRect: real, getClientRects: rects });
  }
});

it('on a phone puts out of reach what comes behind it later too, and gives all of it back', async () => {
  page.narrow = true;
  await open(address(HUB, 'overview'));
  await until(() => $('.panel-content'));
  const late = Object.assign(document.createElement('nav'), { className: 'audit-rail' });
  $('#main')!.append(late);
  await until(() => late.hasAttribute('inert'));
  await press('Escape');
  await until(() => !$('.page-panel'));
  expect([late.hasAttribute('inert'), $('#screen')!.hasAttribute('inert')]).toEqual([false, false]);
});

it('closed over a list without the page, gives the focus to the name of the screen', async () => {
  await open(`${address(HUB, 'overview')}&q=nothing-like-it`);
  await until(() => $('.panel-content') && $('#screen h1'));
  await press('Escape');
  await until(() => !$('.page-panel'));
  expect(document.activeElement).toBe($('#screen h1'));
});
