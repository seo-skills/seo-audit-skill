/**
 * The gate against a crawl that read far less of the site. What got worse on a
 * page of both fails it, a broken link or image too; what only more pages can
 * show does not; and it says what it did not read.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import '../rules/loader.js';
import { COVERAGE_RULES } from '../audit/coverage-rules.js';
import { runCompare } from '../commands/compare.js';
import type { PageRecord } from '../site/page-record.js';
import { closeAuditsDatabase, getAuditsDatabase } from '../storage/index.js';
import { makeAuditResult, type RuleSpec } from '../storage/audits-db/test-fixtures.js';
import { saveAuditToDatabase } from '../storage/save-audit.js';
import type { RuleStatus } from '../types.js';

const SITE = 'https://shop.test/';
let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'seomator-gate-'));
  process.env['SEOMATOR_HOME'] = home;
});
afterEach(() => {
  closeAuditsDatabase();
  delete process.env['SEOMATOR_HOME'];
  rmSync(home, { recursive: true, force: true });
  process.exitCode = undefined;
  vi.restoreAllMocks();
});

type Check = 'ok' | 'broken' | 'unverified' | 'not-checked';
/** Links and images of the home page, by address, and what came of each */
interface Home {
  links?: Record<string, Check>;
  images?: Record<string, Check>;
  /** Results that no address decides */
  rules?: Record<string, RuleStatus>;
  /** What a check of addresses answers, where its links or images do not decide it */
  answers?: Record<string, RuleStatus>;
  /** Internal links that work, beside `links` */
  more?: number;
  /** Whether the audit kept its links and files */
  tables?: boolean;
}

const record = (position: number, url: string): PageRecord => ({
  position, url, finalUrl: null, state: 'audited', statusCode: 200, firstStatus: 200, redirects: 0, redirectTarget: null, error: null, contentType: 'text/html', depth: position,
  indexability: 'indexable', indexabilityReason: null, nofollow: false, title: url, description: null, h1: null, canonical: null, lang: 'en', pageKind: null, wordCount: 1, responseMs: 1,
  sizeBytes: 1, images: 0, inlinks: 0, outlinks: 0, externalLinks: 0, inSitemap: null, contentHash: null, mainHash: null, render: 'off', lcpMs: null, cls: null, inpMs: null, fcpMs: null,
  ttfbMs: null, tbtMs: null, domNodes: 1, metrics: {},
});

function crawl(pages: number, { links: given = {}, images = {}, rules = {}, answers = {}, more = 0, tables = true }: Home = {}): void {
  const links = { ...given, ...Object.fromEntries(Array.from({ length: more }, (_, i) => [`${SITE}more-${i}`, 'ok' as Check])) };
  const urls = Array.from({ length: pages }, (_, i) => `${SITE}${i || ''}`);
  const own = (url: string) => url.startsWith(SITE);
  const broken = (of: Record<string, Check>, keep: (url: string) => boolean) => Object.keys(of).filter((url) => of[url] === 'broken' && keep(url));
  const named = (ruleId: string, list: string[], field: string) => [answers[ruleId] ? { pageUrl: SITE, status: answers[ruleId], ...(answers[ruleId] === 'not-measured' && { weight: 0 }) } : { pageUrl: SITE, status: (list.length > 0 ? 'fail' : 'pass') as RuleStatus, ...(list.length > 0 && { details: { brokenCount: list.length, [field]: field === 'brokenImages' ? list.map((src) => ({ src })) : list.map((href) => ({ href })) } }) }];
  const spec: RuleSpec = {
    core: { 'core-title-present': urls.map((pageUrl) => ({ pageUrl, status: 'pass' })) },
    links: { 'links-broken-internal': named('links-broken-internal', broken(links, own), 'brokenLinks'), 'links-external-valid': named('links-external-valid', broken(links, (url) => !own(url)), 'brokenLinks') },
    images: { 'images-broken': named('images-broken', broken(images, () => true), 'brokenImages') },
    ...(Object.keys(rules).length > 0 && { content: Object.fromEntries(Object.entries(rules).map(([id, status]) => [id, [{ pageUrl: SITE, status, ...(status === 'not-measured' && { weight: 0 }) }]])) }),
  };
  const none = { redirectsTo: null, reason: null };
  const status = (check: Check) => ({ ok: 200, broken: 404, unverified: 403, 'not-checked': null })[check];
  saveAuditToDatabase(makeAuditResult(SITE, spec), {
    db: getAuditsDatabase(),
    run: { crawl: true, scoringVersion: 9 } as never,
    pages: urls.map((url, i) => record(i, url)),
    ...(tables && {
      links: {
        pages: new Map([[0, Object.keys(links).map((url) => ({ url, internal: own(url), type: 'link' as const, anchor: 'x', nofollow: false, sponsored: false, ugc: false, navigation: false }))]]),
        targets: Object.entries(links).map(([url, check]) => ({ ...none, url, internal: own(url), page: null, check, status: status(check) })),
      },
      files: {
        pages: new Map([[0, Object.keys(images).map((url) => ({ url, kind: 'image' as const, source: 'img' as const, own: own(url) }))]]),
        files: Object.entries(images).map(([url, check]) => ({ ...none, url, format: 'png', check, status: status(check), bytes: null, transferBytes: null, redirects: null, redirectStatus: null })),
        leftOut: 0,
      },
    }),
  });
}

async function gate(options: { failOnNewIssues?: boolean; failOnRegression?: boolean }) {
  const lines: string[] = [];
  vi.spyOn(console, 'log').mockImplementation((...args) => void lines.push(args.join(' ')));
  await runCompare('shop.test', { json: false, trend: false, failOnRegression: false, ...options });
  vi.restoreAllMocks();
  const code = Number(process.exitCode ?? 0);
  process.exitCode = undefined;
  const out = lines.join('\n');
  return { code, out, said: out.slice(out.indexOf('The earlier crawl read far less')) };
}
const GATES = [{ failOnNewIssues: true }, { failOnRegression: true }];

const CHAINS = 'links-redirect-chains';
const [GONE, OLD, AWAY] = [`${SITE}gone`, `${SITE}old`, 'https://other.example/x'];

describe('a page of both crawls that got worse', () => {
  it.each<[name: string, rule: string, before: Home, after: Home]>([
    ['a new broken internal link', 'links-broken-internal', {}, { links: { [GONE]: 'broken' } }],
    ['an internal link that worked', 'links-broken-internal', { links: { [GONE]: 'ok' } }, { links: { [GONE]: 'broken' } }],
    ['an external link that worked', 'links-external-valid', { links: { [AWAY]: 'ok' } }, { links: { [AWAY]: 'broken' } }],
    ['a new broken image', 'images-broken', {}, { images: { [`${SITE}a.png`]: 'broken' } }],
    ['a new broken link on a page where one link refused the check', 'links-broken-internal', { links: { [OLD]: 'unverified' }, answers: { 'links-broken-internal': 'not-measured' } }, { links: { [OLD]: 'unverified', [GONE]: 'broken' } }],
    ['a link that worked beside one that refused the check', 'links-broken-internal', { links: { [OLD]: 'unverified', [GONE]: 'ok' }, answers: { 'links-broken-internal': 'not-measured' } }, { links: { [OLD]: 'broken', [GONE]: 'broken' } }],
    ['a new broken image where no image server answered', 'images-broken', { images: { [`${SITE}a.png`]: 'unverified' }, answers: { 'images-broken': 'not-measured' } }, { images: { [`${SITE}a.png`]: 'unverified', [`${SITE}b.png`]: 'broken' } }],
    ['a new broken image beside images not asked for', 'images-broken', {}, { images: { [`${SITE}a.png`]: 'broken', [`${SITE}b.png`]: 'not-checked' } }],
    ['a redirecting link on a page of 20 links', CHAINS, { rules: { [CHAINS]: 'pass' }, more: 20 }, { rules: { [CHAINS]: 'warn' }, more: 20 }],
    ['one new beside one nobody had an answer of', 'links-external-valid', { links: { [AWAY]: 'unverified' } }, { links: { [AWAY]: 'broken', [`${AWAY}2`]: 'broken' } }],
  ])('fails for %s', async (_, rule, before, after) => {
    crawl(1, before);
    crawl(20, after);
    for (const options of GATES) {
      const { code, said } = await gate(options);
      expect(code).toBe(1);
      expect(said).toContain(`worse in ${rule}`);
    }
  });

  it('fails for a broken link in the place of another, which only the gate for new issues reads', async () => {
    crawl(1, { links: { [OLD]: 'broken' } });
    crawl(20, { links: { [GONE]: 'broken' } });
    expect((await gate({ failOnNewIssues: true })).code).toBe(1);
    expect((await gate({ failOnRegression: true })).code).toBe(0);
  });
});

describe('what is not known to be worse', () => {
  it.each<[name: string, rule: string, before: Home, after: Home]>([
    ['a link that refused the check', 'links-external-valid', { links: { [AWAY]: 'unverified' } }, { links: { [AWAY]: 'broken' } }],
    ['a link that refused a check without an answer', 'links-broken-internal', { links: { [GONE]: 'unverified' }, answers: { 'links-broken-internal': 'not-measured' } }, { links: { [GONE]: 'broken' } }],
    ['an image that was not asked for', 'images-broken', { images: { [`${SITE}a.png`]: 'not-checked' } }, { images: { [`${SITE}a.png`]: 'broken' } }],
    ['links the earlier audit did not keep', 'links-external-valid', { tables: false }, { links: { [AWAY]: 'broken' } }],
    ['a check that had no answer', 'content-word-count', { rules: { 'content-word-count': 'not-measured' } }, { rules: { 'content-word-count': 'fail' } }],
  ])('is called "not checked before", and passes: %s', async (_, rule, before, after) => {
    crawl(1, before);
    crawl(20, after);
    for (const options of GATES) {
      const { code, said } = await gate(options);
      expect(code).toBe(0);
      expect(said).toContain('nothing is known to be worse');
      expect(said).toContain(`Not checked before, so not known to be new: ${rule} on 1 page`);
    }
  });

  it('is said of a page that failed before too', async () => {
    const both: Record<string, Check> = { [OLD]: 'broken' };
    crawl(1, { links: { ...both, [GONE]: 'unverified' } });
    crawl(20, { links: { ...both, [GONE]: 'broken' } });
    const { code, said } = await gate({ failOnNewIssues: true });
    expect(code).toBe(0);
    expect(said).toContain('Whether an address is newly broken cannot be told: links-broken-internal on 1 page');
  });
});

describe('what the later crawl did not check', () => {
  const [A, B] = [`${SITE}a.png`, `${SITE}b.png`];
  it.each<[name: string, rule: string, before: Home, after: Home]>([
    ['images past the budget', 'images-broken', { images: { [A]: 'ok' } }, { images: { [A]: 'ok', [B]: 'not-checked' }, answers: { 'images-broken': 'not-measured' } }],
    ['images past the budget, of an audit without its files', 'images-broken', { tables: false }, { tables: false, answers: { 'images-broken': 'not-measured' } }],
    ['links past the budget, where the check passes', 'links-external-valid', { links: { [AWAY]: 'ok' } }, { links: { [AWAY]: 'not-checked' } }],
    ['a check without an answer', 'content-word-count', { rules: { 'content-word-count': 'pass' } }, { rules: { 'content-word-count': 'not-measured' } }],
  ])('is not called "nothing is worse": %s', async (_, rule, before, after) => {
    crawl(1, before);
    crawl(20, after);
    for (const options of GATES) {
      const { code, said } = await gate(options);
      expect(code).toBe(0);
      expect(said).toContain('nothing is known to be worse');
      expect(said).toContain(`Not all checked this time, so a new fault may not show: ${rule} on 1 page`);
    }
  });

  it('is not spoken of where the earlier crawl did not check it either', async () => {
    const same: Home = { links: { [AWAY]: 'not-checked' }, rules: { 'content-word-count': 'not-measured' } };
    crawl(1, same);
    crawl(20, same);
    const { code, said } = await gate({ failOnNewIssues: true });
    expect(code).toBe(0);
    expect(said).toContain('nothing is worse');
    expect(said).not.toContain('Not all checked this time');
  });
});

describe('a page with more links than the redirect check follows', () => {
  it.each<[name: string, before: Home, after: Home]>([
    ['in the later crawl', { more: 20 }, { more: 21 }],
    ['in the earlier crawl', { more: 21 }, { more: 20 }],
    ['or not known', { tables: false }, { tables: false }],
  ])('is only named, and passes: %s', async (_, before, after) => {
    crawl(1, { ...before, rules: { [CHAINS]: 'pass' } });
    crawl(20, { ...after, rules: { [CHAINS]: 'warn' } });
    for (const options of GATES) {
      const { code, said } = await gate(options);
      expect(code).toBe(0);
      expect(said).toContain(`left out since more of the site was read: ${CHAINS}`);
    }
  });
});

describe('two crawls of the same size', () => {
  const refused: Home = { links: { [OLD]: 'unverified' }, answers: { 'links-broken-internal': 'not-measured' } };
  it('fails for a new broken link beside one that refused the earlier check, and names it', async () => {
    crawl(3, refused);
    crawl(3, { links: { [OLD]: 'unverified', [GONE]: 'broken' } });
    const { code, out } = await gate({ failOnNewIssues: true });
    expect(code).toBe(1);
    expect(out).toContain('Newly broken addresses on pages the earlier audit could not check in full: links-broken-internal on 1 page');
  });

  it('passes when the link that refused is the broken one', async () => {
    crawl(3, refused);
    crawl(3, { links: { [OLD]: 'broken' } });
    expect((await gate({ failOnNewIssues: true })).code).toBe(0);
  });
});

describe('more of the site read', () => {
  it('passes, and names the checks left out and those that look worse for it', async () => {
    const rules = (status: RuleStatus) => ({ rules: { 'content-duplicate-exact': status, 'links-orphan-pages': status } });
    crawl(1, rules('pass'));
    crawl(20, rules('fail'));
    for (const options of GATES) {
      const { code, said } = await gate(options);
      expect(code).toBe(0);
      expect(said).toContain('nothing is worse');
      expect(said).toContain('Worse on these pages, and left out since more of the site was read: content-duplicate-exact, links-orphan-pages');
      for (const id of COVERAGE_RULES) expect(said.split('Checks left out: ')[1]).toContain(id);
    }
  });
});
