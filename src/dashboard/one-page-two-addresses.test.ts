/**
 * One page audited twice, its address written in two ways: Compare matches it
 * with itself, and a page that did not change fails no gate. In a crawl the two
 * forms stay two pages.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import '../rules/loader.js';
import { runCompare } from '../commands/compare.js';
import { closeAuditsDatabase, getAuditsDatabase } from '../storage/index.js';
import { makeAuditResult } from '../storage/audits-db/test-fixtures.js';
import { saveAuditToDatabase } from '../storage/save-audit.js';
import type { PageRecord } from '../site/page-record.js';
import type { RuleStatus } from '../types.js';
import { compareChangedPages, compareChanges, comparePage, compareStored } from './comparison.js';

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'seomator-one-page-'));
  process.env['SEOMATOR_HOME'] = home;
});
afterEach(() => {
  closeAuditsDatabase();
  delete process.env['SEOMATOR_HOME'];
  rmSync(home, { recursive: true, force: true });
  process.exitCode = undefined;
  vi.restoreAllMocks();
});

const record = (position: number, url: string, over: Partial<PageRecord> = {}): PageRecord => ({
  position, url, finalUrl: null, state: 'audited', statusCode: 200, firstStatus: 200, redirects: 0, redirectTarget: null, error: null,
  contentType: 'text/html', depth: position, indexability: 'indexable', indexabilityReason: null, nofollow: false, title: 'Widgets', description: null, h1: null,
  canonical: null, lang: 'en', pageKind: null, wordCount: 1, responseMs: 1, sizeBytes: 1, images: 0, inlinks: 0, outlinks: 0, externalLinks: 0, inSitemap: null,
  contentHash: null, mainHash: null, render: 'off', lcpMs: null, cls: null, inpMs: null, fcpMs: null, ttfbMs: null, tbtMs: null, domNodes: 1, metrics: {}, ...over,
});

interface Saved {
  crawl?: boolean;
  title?: RuleStatus;
  /** Broken images, as the page's own address resolves them */
  images?: string[];
}
/** An audit of these pages with one failing check on each, so an unmatched page shows as a new issue */
function save(pages: PageRecord[], { crawl = false, title = 'fail', images = [] }: Saved = {}): string {
  const spec = {
    core: { 'core-title-present': pages.map(({ url }) => ({ pageUrl: url, status: title })) },
    ...(images.length > 0 && { images: { 'images-broken': pages.map(({ url }) => ({ pageUrl: url, status: 'fail' as const, details: { brokenCount: images.length, brokenImages: images.map((path) => ({ src: new URL(path, url).href })) } })) } }),
  };
  return saveAuditToDatabase(makeAuditResult(pages[0]!.url, spec), { db: getAuditsDatabase(), run: { crawl, scoringVersion: 9 } as never, pages }).auditId;
}
const one = (url: string, saved: Saved = {}, over: Partial<PageRecord> = {}) => save([record(0, url, over)], saved);

async function gate(from: string, to: string): Promise<number> {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  await runCompare(undefined, { from, to, json: false, trend: false, failOnRegression: true, failOnNewIssues: true });
  vi.restoreAllMocks();
  const code = Number(process.exitCode ?? 0);
  process.exitCode = undefined;
  return code;
}
const pagesOf = (after: string, before: string) => compareChanges(getAuditsDatabase(), after, before)!.pages;
const codes = (after: string, before: string) => compareStored(getAuditsDatabase(), after, before)!.notices.map(({ code }) => code);

const A = 'https://shop.test/a';
const FORMS: Array<[string, string, string]> = [
  ['the last slash', A, `${A}/`],
  ['the last slash of a site', 'https://shop.test', 'https://shop.test/'],
  ['a fragment', A, `${A}#top`],
  ['www', A, 'https://www.shop.test/a'],
  ['the scheme', A, 'http://shop.test/a'],
];

describe('two audits of one page', () => {
  it.each(FORMS)('match it whatever the difference: %s', async (_, x, y) => {
    for (const [from, to] of [[x, y], [y, x]] as const) {
      const images = { images: ['/gone.png', 'https://cdn.other.test/gone.png'] };
      const [before, after] = [one(from, images), one(to, images)];
      expect(pagesOf(after, before)).toMatchObject({ before: 1, after: 1, both: 1, changed: 0 });
      expect(await gate(before, after)).toBe(0);
      expect(codes(after, before)).toEqual(new URL(from).href === new URL(to).href ? [] : ['other-address']);
      // Found by either address
      for (const url of [from, to]) expect(comparePage(getAuditsDatabase(), after, before, url)).toMatchObject({ url: to, presence: 'both', issues: [{ change: 'stayed' }, { change: 'stayed', addresses: { added: [], gone: [] } }] });
    }
  });

  it('still show what did change', async () => {
    const [before, after] = [one(A, { title: 'pass', images: ['/x.png'] }), one('https://www.shop.test/a/', { images: ['/x.png', '/y.png'] }, { title: 'Gadgets' })];
    const [page] = compareChangedPages(getAuditsDatabase(), after, before)!.pages;
    expect(page).toMatchObject({ presence: 'both', facts: [{ fact: 'title', before: 'Widgets', after: 'Gadgets' }], issues: [{ ruleId: 'core-title-present', change: 'appeared' }, { ruleId: 'images-broken', addresses: { added: ['https://www.shop.test/y.png'], gone: [] } }] });
    expect(await gate(before, after)).toBe(1);
  });

  it('are no change when one address redirects to the other', async () => {
    const moved = { finalUrl: `${A}/`, firstStatus: 301, redirects: 1, redirectTarget: `${A}/` };
    const [through, direct] = [one(A, {}, moved), one(`${A}/`)];
    for (const [before, after] of [[through, direct], [direct, through]] as const) {
      expect(pagesOf(after, before)).toMatchObject({ both: 1, changed: 0 });
      expect(await gate(before, after)).toBe(0);
    }
    const status = comparePage(getAuditsDatabase(), direct, through, A)!.facts.find(({ fact }) => fact === 'status');
    expect(status).toMatchObject({ state: 'not-compared', why: `asked for as ${A} and as ${A}/` });
  });

  it('are no change when both redirect, each to its own form of the page', async () => {
    const to = (url: string) => ({ finalUrl: url, firstStatus: 301, redirects: 1, redirectTarget: url });
    const [before, after] = [one('http://shop.test/a', { images: ['/x.png'] }, to(`${A}/`)), one('http://www.shop.test/a', { images: ['/x.png'] }, to('https://www.shop.test/a/'))];
    expect(pagesOf(after, before)).toMatchObject({ both: 1, changed: 0 });
    const page = comparePage(getAuditsDatabase(), after, before, A.replace('https', 'http'))!;
    expect(page.facts.find(({ fact }) => fact === 'title')).toMatchObject({ state: 'same' });
    // Read at the page's own address in both, so its images can be compared
    expect(page.issues.find(({ ruleId }) => ruleId === 'images-broken')!.addresses).toEqual({ added: [], gone: [] });
    expect(await gate(before, after)).toBe(0);
  });

  it('are read from an audit stored before 9.0 too', () => {
    const [before, after] = [one(A), one(`${A}/`)];
    const raw = getAuditsDatabase().getDb();
    const { id } = getAuditsDatabase().getAudit(before)!;
    raw.prepare("INSERT INTO audit_results (audit_id, category_id, rule_id, rule_name, page_url, page_url_hash, status, score, message) SELECT ?, 'core', 'core-title-present', 'Title', ?, lower(hex(?)), 'fail', 0, 'none'").run(id, A, A);
    raw.prepare('DELETE FROM audit_rules WHERE audit_id = ?').run(id);
    raw.prepare('DELETE FROM audit_pages WHERE audit_id = ?').run(id);
    expect(pagesOf(after, before)).toMatchObject({ both: 1, changed: 0 });
  });

  it('are two pages when they are: another path, another query, a copy on another host, or two that lead to one login page', () => {
    for (const other of ['https://shop.test/b', `${A}?id=2`, 'https://staging.shop.test/a']) expect(pagesOf(one(other), one(A)), other).toMatchObject({ both: 0 });
    const login = { finalUrl: 'https://shop.test/login', firstStatus: 302, redirects: 1, redirectTarget: 'https://shop.test/login' };
    expect(pagesOf(one('https://shop.test/cart', {}, login), one('https://shop.test/orders', {}, login))).toMatchObject({ both: 0 });
  });
});

describe('a crawl', () => {
  it('keeps the two forms apart, whether one redirects or both answer', () => {
    const redirect = { state: 'redirect' as const, finalUrl: `${A}/`, firstStatus: 301, redirects: 1, redirectTarget: `${A}/`, indexability: 'redirect' as const };
    const both = () => save([record(0, `${A}/`), record(1, A, redirect)], { crawl: true });
    const [before, after] = [both(), both()];
    expect(pagesOf(after, before)).toMatchObject({ before: 2, after: 2, both: 2, changed: 0 });
    const only = save([record(0, A)], { crawl: true });
    const slash = save([record(0, `${A}/`)], { crawl: true });
    expect(pagesOf(slash, only)).toMatchObject({ both: 0, kinds: { new: 1, 'not-seen': 1 } });
    // Nor is a page of a crawl taken for the page of an audit of one
    expect(pagesOf(one(A), slash)).toMatchObject({ both: 0 });
  });
});
