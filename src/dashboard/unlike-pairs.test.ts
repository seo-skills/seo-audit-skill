/** Audits of two different pages, and two crawls of very different size: what Compare says of them, and when a gate holds */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import '../rules/loader.js';
import { runCompare, type CompareOptions } from '../commands/compare.js';
import { closeAuditsDatabase, getAuditsDatabase } from '../storage/index.js';
import { makeAuditResult } from '../storage/audits-db/test-fixtures.js';
import { saveAuditToDatabase } from '../storage/save-audit.js';
import type { RuleStatus } from '../types.js';
import { compareStored } from './comparison.js';

const SITE = 'https://shop.test/';
let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'seomator-unlike-'));
  process.env['SEOMATOR_HOME'] = home;
});
afterEach(() => {
  closeAuditsDatabase();
  delete process.env['SEOMATOR_HOME'];
  rmSync(home, { recursive: true, force: true });
  process.exitCode = undefined;
  vi.restoreAllMocks();
});

const save = (url: string, pages: string[], crawl: boolean, score: number, status: RuleStatus) =>
  saveAuditToDatabase(makeAuditResult(url, { core: { 'core-title-present': pages.map((pageUrl) => ({ pageUrl, status })) } }, score), {
    db: getAuditsDatabase(),
    run: { crawl, scoringVersion: 9 } as never,
  }).auditId;
const onePage = (url: string, score = 80, status: RuleStatus = 'pass') => save(url, [url], false, score, status);
const crawled = (pages: number, score = 80) => save(SITE, Array.from({ length: pages }, (_, i) => `${SITE}${i || ''}`), true, score, 'pass');

async function cli(options: Partial<CompareOptions> = {}) {
  const lines: string[] = [];
  const keep = (...args: unknown[]) => void lines.push(args.join(' '));
  vi.spyOn(console, 'log').mockImplementation(keep);
  vi.spyOn(console, 'error').mockImplementation(keep);
  await runCompare('shop.test', { json: false, trend: false, failOnRegression: false, ...options });
  vi.restoreAllMocks();
  const code = Number(process.exitCode ?? 0);
  process.exitCode = undefined;
  return { code, text: lines.join('\n') };
}
const compared = (now: string, was: string) => compareStored(getAuditsDatabase(), now, was)!;
const codes = (now: string, was: string) => compared(now, was).notices.map(({ code }) => code);

describe('audits of one page each', () => {
  it('of two pages are not alike, so no gate fails, and the page’s own last audit is named', async () => {
    const own = onePage(`${SITE}b`, 90);
    const other = onePage(`${SITE}a`, 90);
    const now = onePage(`${SITE}b`, 50, 'fail');
    const { comparable, notices } = compared(now, other);
    expect(comparable).toBe(false);
    expect(notices).toEqual([
      expect.objectContaining({ code: 'different-pages', material: true, instead: { previous: own, current: now, command: `seomator compare --from ${own} --to ${now}` } }),
    ]);
    // Asked for backwards, it is still the newer one that is asked about
    expect(compared(other, now).notices.find(({ code }) => code === 'different-pages')!.instead).toMatchObject({ previous: own, current: now });
    // The pair is still the one it was
    const { code, text } = await cli({ failOnRegression: true, failOnNewIssues: true });
    expect(code).toBe(0);
    expect(text).toContain(`previous  ${other}`);
    expect(text).toContain(`seomator compare --from ${own} --to ${now}`);
    expect(text).toContain('Not failing on regression: the two audits are of different pages');
    // Its own pair does fail
    expect((await cli({ from: own, to: now, failOnRegression: true })).code).toBe(1);
  });

  it('of one page are alike, however its address is written', () => {
    const first = onePage(`${SITE}a`);
    for (const form of [`${SITE}a/`, 'http://shop.test/a', `${SITE}a#top`]) expect(codes(onePage(form), first), form).not.toContain('different-pages');
    expect(codes(onePage(`${SITE}a?id=2`), first)).toContain('different-pages');
  });

  it('of an address and of where it redirects are alike', () => {
    const [from, to] = [onePage(`${SITE}old`), onePage(`${SITE}new`)];
    expect(codes(to, from)).toContain('different-pages');
    getAuditsDatabase().getDb().prepare('UPDATE audit_pages SET final_url = ? WHERE url = ?').run(`${SITE}new`, `${SITE}old`);
    expect(codes(to, from)).not.toContain('different-pages');
  });

  it('of a page and its copy on another site are compared as before', () => {
    const live = onePage(`${SITE}a`);
    expect(codes(onePage('https://staging.shop.test/a'), live)).toEqual(['different-site']);
    expect(codes(onePage('https://staging.shop.test/b'), live)).toContain('different-pages');
  });

  it('says nothing of crawls that started at different addresses', () => {
    const was = crawled(3);
    const now = save(`${SITE}1`, [`${SITE}1`, `${SITE}2`, `${SITE}3`], true, 80, 'pass');
    expect(codes(now, was)).toEqual([]);
  });
});

describe('crawls of very different size', () => {
  it('are compared as asked, with a warning and the command for a closer pair', async () => {
    const whole = crawled(40);
    const cut = crawled(1);
    const now = crawled(41, 70);
    const { comparable, previous, notices } = compared(now, cut);
    expect([comparable, previous.auditId]).toEqual([true, cut]);
    expect(notices).toEqual([expect.objectContaining({ code: 'different-coverage', material: false, instead: { previous: whole, current: now, command: `seomator compare --from ${whole} --to ${now}` } })]);
    const { text, code } = await cli({ against: cut, failOnRegression: true });
    expect(text).toContain(`previous  ${cut}`);
    expect(text).toContain('The earlier crawl read 1 page, the later one 41 pages.');
    expect(text).toContain(`    seomator compare --from ${whole} --to ${now}`);
    // The gate reads the pair as it did
    expect(code).toBe(1);
  });

  it('name no pair without the newer of the two, whichever way they are asked for', () => {
    const lone = crawled(40);
    const second = crawled(42);
    expect(compared(second, lone).notices).toEqual([]);
    const cut = crawled(2);
    // `lone` and `second` are alike, and say nothing of the audit asked about
    for (const [now, was] of [[cut, second], [second, cut]] as const) expect(compared(now, was).notices[0]).not.toHaveProperty('instead');
    const again = crawled(3);
    for (const [now, was] of [[again, second], [second, again]] as const) expect(compared(now, was).notices[0]!.instead).toMatchObject({ previous: cut, current: again });
    const [notice] = compared(cut, second).notices;
    expect(notice!.instead).toBeUndefined();
    expect(notice!.message).toContain('crawl the site again');
  });

  it('leaves a small site that grew alone', () => {
    const was = crawled(2);
    expect(codes(crawled(6), was)).toEqual([]);
  });
});
