/**
 * `compare_audits` against `seomator compare --json` of the same two audits:
 * the numbers are the same, a partial fix and the changed pages are there, and
 * a list that is cut says so and can be read to its end.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import '../rules/loader.js';
import { runCompare, type CompareOptions } from '../commands/compare.js';
import { getAuditsDatabase } from '../storage/index.js';
import { saveAuditToDatabase } from '../storage/save-audit.js';
import { makeAuditResult, type PageOutcome, type RuleSpec } from '../storage/audits-db/test-fixtures.js';
import { createMcpServer } from './server.js';

const SITE = 'https://shop.test/';
const ALL = Array.from({ length: 12 }, (_, i) => `${SITE}p${i}`);
/** The rule warns on the first `n` pages and passes on the others */
const on = (n: number, pages = ALL): PageOutcome[] => pages.map((pageUrl, i) => ({ pageUrl, status: i < n ? 'warn' : 'pass', message: i < n ? 'Too long' : 'Fine' }));
/** Twelve rules that all went away on the first page, more than a row of the list holds */
const several = (n: number) => Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`perf-rule-${i}`, on(n)]));

let small: string;
let before: string;
let after: string;
let mcp: Client;

const save = (spec: RuleSpec, score: number) => {
  const result = makeAuditResult(SITE, spec, score);
  return saveAuditToDatabase(result, { run: { crawl: true } as never }).auditId;
};
const call = async (args: Record<string, unknown>): Promise<any> => {
  const answer = (await mcp.callTool({ name: 'compare_audits', arguments: args })) as { content: Array<{ text: string }> };
  return JSON.parse(answer.content[0]!.text);
};
const cli = async (options: Partial<CompareOptions>): Promise<any> => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    await runCompare(undefined, { json: true, trend: false, failOnRegression: false, from: before, to: after, ...options });
    return JSON.parse(log.mock.calls.map(([text]) => text).join(''));
  } finally {
    log.mockRestore();
    process.exitCode = undefined;
  }
};

beforeAll(async () => {
  getAuditsDatabase();
  small = save({ core: { 'core-title-length': on(1, ALL.slice(0, 1)) } }, 70);
  before = save({ core: { 'core-title-length': on(11), 'core-h1-present': on(3) }, perf: several(1) }, 60);
  after = save({ core: { 'core-title-length': on(4), 'core-h1-present': on(3) }, perf: several(0) }, 65);
  const server = createMcpServer({ allowPrivate: false, allowHosts: [] });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  mcp = new Client({ name: 'test', version: '1.0.0' });
  await mcp.connect(clientSide);
});

describe('compare_audits', () => {
  it('has the fix on some of the pages, which leaves the status of the rule as it was', async () => {
    const answer = await call({ a: after, b: before });
    expect(answer.rules.improved.map((rule: any) => rule.ruleId)).not.toContain('core-title-length');
    expect(answer.changes.issues.find((rule: any) => rule.ruleId === 'core-title-length')).toMatchObject({ before: 11, after: 4, resolved: 7, stayed: 4 });
    expect(answer.changes).toMatchObject({ issuesTotal: 13, issuesTruncated: false, issuesUnchanged: 1 });
  });

  it('has the numbers of the command, whichever slices they are read in', async () => {
    const want = await cli({});
    const first = await call({ a: after, b: before, limit: 2, issueLimit: 5 });
    expect(first).toMatchObject({ scoreDelta: want.scoreDelta, notices: want.notices, rules: { improved: want.improved, regressed: want.regressed }, changes: { pages: want.changes.pages, issuesTruncated: true } });
    const issues = [...first.changes.issues];
    for (let at = first.changes.nextIssueOffset; at !== undefined; ) {
      const { changes } = await call({ a: after, b: before, issueLimit: 5, issueOffset: at });
      issues.push(...changes.issues);
      at = changes.nextIssueOffset;
    }
    expect(issues).toEqual(want.changes.issues.filter((rule: any) => rule.ruleId !== 'core-h1-present'));
    expect(first.pages).toMatchObject({ total: want.pages.total, truncated: true, cursor: '2' });
    const pages = [...first.pages.pages];
    for (let cursor = first.pages.cursor; cursor; ) {
      const next = await call({ a: after, b: before, limit: 2, cursor });
      expect(next).toHaveProperty('notices');
      expect(next).not.toHaveProperty('changes');
      pages.push(...next.pages.pages);
      cursor = next.pages.cursor;
    }
    expect(pages.map((page) => [page.url, page.kinds])).toEqual(want.pages.pages.map((page: any) => [page.url, page.kinds]));
  });

  it('says what it cut of a page, and gives all of it with url', async () => {
    const answer = await call({ a: after, b: before });
    const page = answer.pages.pages.find((row: any) => row.url === ALL[0]);
    expect(page.issues).toHaveLength(8);
    expect(page.cut).toEqual({ issues: '8 of 12' });
    expect(answer.pages.cutHint).toContain('url');
    expect((await call({ a: after, b: before, url: ALL[0] })).page).toEqual((await cli({ page: ALL[0]! })).page);
    // The rule asked for comes before the cut
    const last = page.issues.map((issue: any) => issue.ruleId).includes('perf-rule-9') ? 'perf-rule-2' : 'perf-rule-9';
    expect((await call({ a: after, b: before, ruleId: last })).pages.pages.find((row: any) => row.url === ALL[0]).issues[0].ruleId).toBe(last);
  });

  it('lists the pages where one rule was fixed', async () => {
    const answer = await call({ a: after, b: before, ruleId: 'core-title-length', issue: 'resolved' });
    expect(answer.pages.pages.map((page: any) => page.url).sort()).toEqual(ALL.slice(4, 11).sort());
    expect(answer.changes.issues).toHaveLength(1);
    expect((await call({ a: after, b: before, ruleId: 'core-h1-present' })).changes.issues).toMatchObject([{ before: 3, after: 3, stayed: 3 }]);
  });

  it('names the pair that compares better, ready to ask for', async () => {
    expect(await call({ a: after, b: small })).toMatchObject({
      notices: expect.arrayContaining([expect.objectContaining({ code: 'different-coverage' })]),
      betterPair: { a: after, b: before, because: 'different-coverage' },
    });
    expect((await call({ a: before, b: after })).betterPair).toEqual({ a: after, b: before, because: 'reversed' });
    expect(await call({ a: after, b: before })).not.toHaveProperty('betterPair');
  });

  it('refuses what would read as "nothing changed"', async () => {
    expect(await call({ a: after, b: before, url: `${SITE}nope` })).toMatchObject({ code: 'page-not-found' });
    expect(await call({ a: after, b: before, ruleId: 'core-nope' })).toMatchObject({ code: 'usage' });
    expect(await call({ a: after, b: before, issue: 'resolved' })).toMatchObject({ code: 'usage' });
    expect(await call({ a: after, b: before, url: ALL[0], limit: 3 })).toMatchObject({ code: 'usage' });
  });
});
