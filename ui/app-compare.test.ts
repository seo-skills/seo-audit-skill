// @vitest-environment jsdom
/** Compare as a reader uses it: each number opens a list of as many rows, and a pair that does not compare says so */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PageRecord } from '../src/site/page-record.js';
import { saveAuditToDatabase } from '../src/storage/save-audit.js';
import { makeAuditResult, tempDatabase } from '../src/storage/audits-db/test-fixtures.js';
import type { AuditRunOptions } from '../src/types.js';
import { forgetEntries } from './lib/entry-store.js';
import { $, click, close, open, settle, text, until, useApp } from './test-app.js';

const RULE = 'core-title-length';
const { db, cleanup } = tempDatabase();
afterAll(cleanup);
useApp(() => db);

const record = (position: number, url: string): PageRecord => ({
  position, url, finalUrl: null, state: 'audited', statusCode: 200, firstStatus: 200, redirects: 0, redirectTarget: null, error: null, contentType: 'text/html', depth: position ? 1 : 0,
  indexability: 'indexable', indexabilityReason: null, nofollow: false, title: url, description: null, h1: null, canonical: null, lang: 'en', pageKind: null, wordCount: 100,
  responseMs: 1, sizeBytes: 1, images: 0, inlinks: 2, outlinks: 0, externalLinks: 0, inSitemap: null, contentHash: null, mainHash: null, render: 'off', lcpMs: null, cls: null, inpMs: null,
  fcpMs: null, ttfbMs: null, tbtMs: null, domNodes: 1, metrics: {},
});
const run = (crawl: boolean) => ({ crawl, maxPages: 300, concurrency: 3, measureCwv: false, mobile: false, simulateInteraction: false, categories: [], timeout: 30_000 }) as AuditRunOptions;

/** An audit of these paths, with the issue on some of them */
function audited(site: string, day: number, paths: readonly string[], failing: readonly string[], { crawl = true, score = 80 } = {}): string {
  const outcomes = paths.map((path) => ({ pageUrl: site + path, status: failing.includes(path) ? ('fail' as const) : ('pass' as const) }));
  const { auditId } = saveAuditToDatabase(makeAuditResult(site, { core: { [RULE]: outcomes } }, score), { db, run: run(crawl), pages: paths.map((path, i) => record(i, site + path)) });
  db.getDb().prepare('UPDATE audits SET started_at = ? WHERE audit_id = ?').run(`2026-12-${String(day).padStart(2, '0')}T10:00:00.000Z`, auditId);
  return auditId;
}

const many = (count: number) => ['', ...Array.from({ length: count - 1 }, (_, i) => `p${i}`)];
let pair: string;
let passedOver: string;
let short: string;
let mixed: string;
beforeAll(() => {
  const site = 'https://shop.test/';
  // On the pages of both: resolved on two, new on one, still on one, and one page is the same
  const before = audited(site, 1, ['', 'a', 'b', 'c', 'd', 'old1', 'old2'], ['', 'a', 'b', 'old1'], { score: 70 });
  pair = `${audited(site, 2, ['', 'a', 'b', 'c', 'd', 'new1', 'new2', 'new3'], ['b', 'c', 'new1'])}/${before}`;
  const other = 'https://example.com/';
  audited(other, 1, many(10), ['p1']);
  short = audited(other, 2, many(2), []);
  passedOver = audited(other, 3, many(10), []);
  const third = 'https://x.test/';
  const one = audited(third, 1, [''], [''], { crawl: false, score: 60 });
  mixed = `${audited(third, 2, many(6), ['p1'])}/${one}`;
});
beforeEach(() => {
  localStorage.clear();
  forgetEntries();
});
afterEach(close);

/** Two crawls of the same pages, the later one with another page limit */
function otherLimit(): [later: string, earlier: string] {
  const site = 'https://trend.test/';
  const earlier = audited(site, 1, many(6), []);
  const later = audited(site, 2, many(6), []);
  db.getDb().prepare("UPDATE audits SET run_json = json_set(run_json, '$.maxPages', 900) WHERE audit_id = ?").run(later);
  return [later, earlier];
}

const row = (id: string) => $<HTMLDetailsElement>(`#${id}`);
const rows = () => document.querySelectorAll('#changed-pages-table [data-page]').length;
const amountOf = (words: string) => Number(/[\d,]+/.exec(words)![0].replace(',', ''));
const legend = (label: string) => [...document.querySelectorAll<HTMLElement>('.compare-columns a')].find((one) => one.querySelector('.chart-key-name')?.textContent?.trim() === label);
/** Opened at the address of a link, as another tab would */
const listOf = async (href: string) => {
  await open(href);
  await until(() => row('changed-pages')?.open && $('#changed-pages-list'));
  await settle(150);
  return rows();
};

describe('the numbers of a comparison', () => {
  it('open as many pages as they say, all the numbers of an issue included', async () => {
    await open(`/compare/${pair}`);
    await click(await until(() => $('.moved-row')));
    const links = [...document.querySelectorAll<HTMLAnchorElement>('.moved-numbers a, .compare-line a')].map((one) => [one.textContent!, one.getAttribute('href')!] as const);
    const numbers = links.filter(([words]) => /\d/.test(words));
    expect(numbers.map(([, href]) => href.split('?')[1])).toEqual(
      expect.arrayContaining(['resolved', 'appeared', 'stayed', 'new-page', 'not-seen'].map((change) => `rule=${RULE}&issue=${change}`))
    );
    for (const [words, href] of numbers) expect([href, await listOf(href)]).toEqual([href, amountOf(words)]);
  });

  it('say of the pages which are the same, changed and new, and these add up to the later crawl', async () => {
    await open(`/compare/${pair}`);
    await until(() => legend('Changed'));
    const bar = text('.compare-columns > :last-child')!;
    const [same, changed, added] = ['Same', 'Changed', 'New'].map((label) => Number(new RegExp(`${label} ?(\\d+)`).exec(bar)![1]));
    expect(same! + changed! + added!).toBe(8);
    expect(added).toBe(3);
    expect(bar).toMatch(/2 pages of Dec 1.* were not crawled this time/);
    const hrefs = ['Same', 'Changed', 'New'].map((label) => legend(label)?.getAttribute('href') ?? null);
    for (const [i, href] of hrefs.entries()) if (href) expect(await listOf(href)).toBe([same, changed, added][i]);
    expect(hrefs[1]).toContain('urls=both');
  });

  it('say how many of them are files, where the audit counts fewer pages than the list has', async () => {
    await open(`/compare/${pair}`);
    await until(() => legend('Changed'));
    expect(text('.compare-columns')).not.toContain('not HTML');
    const later = pair.split('/')[0]!;
    db.getDb().prepare('UPDATE audits SET pages_audited = 6 WHERE audit_id = ?').run(later);
    await open(`/compare/${pair}`);
    await until(() => legend('Changed'));
    expect(text('.compare-columns')).toContain('These are 8 addresses: 6 pages, and 2 files that are not HTML.');
    // The head, the line of changes and the report count the same things: pages where it says pages
    expect(text('#screen')).toContain('7 and 6 pages');
    expect(text('.compare-line')).toContain('1 fewer page');
    expect($('.compare-columns [aria-label^="URLs of the later audit"]')).toBeTruthy();
    await open(`/audits/${later}`);
    await until(() => text('[aria-label="Score"]')?.includes('3 new'));
    expect(text('[aria-label="Score"]')).toContain('3 new URLs');
    db.getDb().prepare('UPDATE audits SET pages_audited = 8 WHERE audit_id = ?').run(later);
    await open(`/audits/${later}`);
    await until(() => text('[aria-label="Score"]')?.includes('3 new'));
    expect(text('[aria-label="Score"]')).toContain('3 new pages');
    await open(`/compare/${pair}`);
    await until(() => $('.compare-line'));
    expect(text('.compare-line')).toContain('1 more page');
  });

  it('say of another page limit only that, where both read as many pages', async () => {
    const [later, earlier] = otherLimit();
    const note = async () => {
      await open(`/compare/${later}/${earlier}`);
      return (await until(() => [...document.querySelectorAll('[role=note]')].find((one) => one.textContent!.includes('page limit')))).textContent;
    };
    expect(await note()).toMatch(/^These audits ran with different settings.*page limit: 300 → 900/);
    db.getDb().prepare('UPDATE audits SET pages_audited = 7 WHERE audit_id = ?').run(later);
    expect(await note()).toMatch(/^These audits covered different amounts of the site/);
  });

  it('show an issue that is only partly fixed with two numbers, and the rest once it is opened', async () => {
    await open(`/compare/${pair}`);
    const issue = await until(() => $('.moved-row'));
    expect(issue.textContent).toMatch(/Resolved: 2.*New: 1/);
    expect(issue.textContent!.match(/\d+/g)).toHaveLength(2);
    await click(issue);
    expect(text('.moved-detail')).toContain('Pages with the issue: 4 before, 3 after. The difference is no number of fixes.');
  });
});

describe('the closed rows of a comparison', () => {
  it('are closed, and a number on the screen opens the pages', async () => {
    await open(`/compare/${pair}`);
    await until(() => row('changed-pages'));
    expect([...document.querySelectorAll('details.chart-closed')].filter((one) => (one as HTMLDetailsElement).open)).toEqual([]);
    await click(await until(() => document.querySelector<HTMLElement>('.compare-line a')));
    await until(() => row('changed-pages')!.open && rows() === 2);
  });

  it('keep the filters in the address, each with a way out of it', async () => {
    await open(`/compare/${pair}?rule=${RULE}&issue=resolved`);
    await until(() => rows() === 2);
    await click([...document.querySelectorAll<HTMLElement>('#changed-pages button')].find((one) => one.getAttribute('aria-label')?.includes('not only these'))!);
    await until(() => !window.location.search.includes('issue='));
    expect(window.location.search).toContain(`rule=${RULE}`);
  });
});

describe('a pair that does not compare', () => {
  it('names the crawl it passed over and why, and where to choose it', async () => {
    await open(`/compare/${passedOver}`);
    await until(() => text('#screen')?.includes('Passed over'));
    const said = text('#screen')!;
    expect(said).toContain(`Passed over ${short} (2 pages)`);
    expect(said).toContain('Choose it under Before');
    expect(said).not.toContain('Name it');
  });

  it('has no colour for better or worse when one is a page and the other a crawl, and says why', async () => {
    await open(`/compare/${mixed}`);
    await until(() => $('.moved, #issue-changes') && $('.compare-delta'));
    expect(text('#screen')).toContain('No number here is green or red as better or worse, because one of the two is an audit of one page and the other a crawl.');
    const coloured = '[style*="--color-pass"], [style*="--color-fail"], [data-way="better"], [data-way="worse"]';
    expect(document.querySelectorAll(`.compare-delta ${coloured.replaceAll(', ', ', .compare-delta ')}, .compare-line [style], .moved [data-way="better"], .moved [data-way="worse"]`)).toHaveLength(0);
    // The same numbers have their colour where the two are alike
    await open(`/compare/${pair}`);
    await until(() => $('.compare-line'));
    expect($('.compare-delta [style*="--color-pass"]')).not.toBeNull();
  });
});
