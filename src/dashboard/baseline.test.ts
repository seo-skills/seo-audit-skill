/**
 * Which audit one is compared with when none is named: not a crawl that read
 * far less of the site, on the command line, over HTTP and over MCP; and what
 * a gate reads when there is no other. The desktop app's handlers are checked
 * in `electron/main/db-bridge.test.ts`.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import '../rules/loader.js';
import { runCompare, type CompareOptions } from '../commands/compare.js';
import { createMcpServer } from '../mcp/server.js';
import { closeAuditsDatabase, getAuditsDatabase } from '../storage/index.js';
import { readFarLess } from '../storage/audits-db/audit-kinds.js';
import { makeAuditResult } from '../storage/audits-db/test-fixtures.js';
import { saveAuditToDatabase } from '../storage/save-audit.js';
import type { RuleStatus } from '../types.js';
import { createReadRoutes } from './api.js';
import { DEFAULT_CAPABILITIES } from './audit-session.js';
import { compareStored } from './comparison.js';
import { projectSettings } from './project-settings.js';
import { listAudits, listDomains } from './queries.js';
import { createServer } from './server.js';
import { getSiteReports } from './site-reports.js';

const SITE = 'https://shop.test/';
const TOKEN = 'token-for-tests';
let home: string;
let server: Server;
beforeAll(async () => {
  const routes = createReadRoutes({ db: getAuditsDatabase, capabilities: DEFAULT_CAPABILITIES, startedAt: 0, invocation: 'global', projectSettings: () => projectSettings(), routes: () => [] });
  server = createServer({ routes, token: TOKEN }).server;
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
});
afterAll(() => void server.close());
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'seomator-baseline-'));
  process.env['SEOMATOR_HOME'] = home;
});
afterEach(() => {
  closeAuditsDatabase();
  delete process.env['SEOMATOR_HOME'];
  rmSync(home, { recursive: true, force: true });
  process.exitCode = undefined;
  vi.restoreAllMocks();
});

type Rules = Record<string, (page: number) => RuleStatus>;
/** A crawl of pages `from` to `from + pages`; the home page is number 0 */
function crawl(pages: number, { score = 80, rules = { 'core-title-present': () => 'pass' } as Rules, from = 0, crawled = true } = {}): string {
  const urls = Array.from({ length: pages }, (_, i) => [from + i, `${SITE}${from + i || ''}`] as const);
  const core = Object.fromEntries(Object.entries(rules).map(([id, status]) => [id, urls.map(([page, pageUrl]) => ({ pageUrl, status: status(page) }))]));
  return saveAuditToDatabase(makeAuditResult(urls[0]![1], { core }, score), { db: getAuditsDatabase(), run: { crawl: crawled, scoringVersion: 9 } as never }).auditId;
}

async function cli(options: Partial<CompareOptions> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  vi.spyOn(console, 'log').mockImplementation((...args) => void out.push(args.join(' ')));
  vi.spyOn(console, 'error').mockImplementation((...args) => void err.push(args.join(' ')));
  vi.spyOn(process.stdout, 'write').mockImplementation((text) => (out.push(String(text)), true));
  await runCompare(options.to ? undefined : 'shop.test', { json: false, trend: false, failOnRegression: false, ...options });
  vi.restoreAllMocks();
  const code = Number(process.exitCode ?? 0);
  process.exitCode = undefined;
  return { code, out: out.join('\n'), err: err.join('\n') };
}

async function http(path: string) {
  const { port } = server.address() as AddressInfo;
  return (await fetch(`http://127.0.0.1:${port}${path}`, { headers: { 'X-SEOmator-Token': TOKEN } })).json() as Promise<any>;
}

async function mcp(args: Record<string, unknown>) {
  const [mine, theirs] = InMemoryTransport.createLinkedPair();
  await createMcpServer({ allowPrivate: false, allowHosts: [] }).connect(theirs);
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(mine);
  const answer = (await client.callTool({ name: 'compare_audits', arguments: args })) as { content: Array<{ text: string }> };
  await client.close();
  return JSON.parse(answer.content[0]!.text);
}

describe('the audit compared with', () => {
  it('is not a crawl that stopped at its first page, and every surface says which was passed over', async () => {
    const whole = crawl(40, { score: 85 });
    const cut = crawl(1, { score: 98 });
    const now = crawl(41, { score: 80 });

    const expected = JSON.parse(JSON.stringify(compareStored(getAuditsDatabase(), now)));
    expect(expected).toMatchObject({ previous: { auditId: whole }, scoreDelta: -5, comparable: true });
    expect(expected.notices).toEqual([{ code: 'passed-over', material: false, message: expect.stringContaining(`Passed over ${cut} (1 page): that crawl read less than half of the 41 pages`) }]);
    expect(await http(`/api/audits/${now}/compare`)).toEqual(expected);
    expect(await mcp({ a: now })).toMatchObject(expected);
    const json = JSON.parse((await cli({ json: true })).out);
    expect(json).toMatchObject({ previous: { auditId: whole }, notices: expected.notices });
    expect((await cli()).out).toContain(`Passed over ${cut}`);

    const db = getAuditsDatabase();
    expect(listAudits(db).find(({ auditId }) => auditId === now)!.change).toBe(-5);
    expect(listDomains(db)[0]!.scoreDelta).toBe(-5);
    expect(db.getComparison(db.getAudit(now)!.id)!.previousAuditId).toBe(db.getAudit(whole)!.id);
    expect(getSiteReports(db, now)).toMatchObject({ previous: { auditId: whole }, notice: expect.stringContaining(`Passed over ${cut}`), coverageDiffers: false });
    expect(getSiteReports(db, now, { against: cut })!.coverageDiffers).toBe(true);
    expect(getSiteReports(db, now, { against: null })!.coverageDiffers).toBeNull();
  });

  it('is never passed over for being larger: a site that fell to one page is held against all it had', () => {
    // One of its own size, which would hide the fall
    crawl(2);
    const before = crawl(359);
    const fallen = compareStored(getAuditsDatabase(), crawl(1))!;
    expect(fallen.previous.auditId).toBe(before);
    expect(fallen.notices.map(({ code }) => code)).toEqual(['different-coverage']);
  });

  it('is the last one when none read enough, with the warning', () => {
    crawl(3);
    const last = crawl(1);
    const { previous, notices } = compareStored(getAuditsDatabase(), crawl(40))!;
    expect(previous.auditId).toBe(last);
    expect(notices.map(({ code }) => code)).toEqual(['different-coverage']);
  });

  it('is the one named, with nothing said of passing over', async () => {
    crawl(40);
    const cut = crawl(1);
    const now = crawl(41);
    expect(compareStored(getAuditsDatabase(), now, cut)!.notices.map(({ code }) => code)).toEqual(['different-coverage']);
    for (const named of [{ from: cut }, { against: cut }]) {
      const json = JSON.parse((await cli({ json: true, ...named })).out);
      expect(json.previous.auditId).toBe(cut);
      expect(json.notices.map(({ code }: { code: string }) => code)).toEqual(['different-coverage']);
    }
  });

  it('is told by the line of the coverage warning: under half, and five pages or more', () => {
    expect([[20, 40], [19, 40], [1, 5], [1, 6], [40, 1]].map(([pages, than]) => readFarLess(pages!, than!))).toEqual([false, true, false, true, false]);
    for (const [was, warned] of [[20, false], [19, true]] as const) {
      const before = crawl(was);
      const now = crawl(40);
      expect(compareStored(getAuditsDatabase(), now, before)!.notices.some(({ code }) => code === 'different-coverage')).toBe(warned);
    }
  });
});

describe('a gate with no baseline but a crawl that read far less', () => {
  const both = { failOnRegression: true, failOnNewIssues: true };
  const onPage = (failing: number): Rules => ({ 'core-title-present': (page) => (page === failing ? 'fail' : 'pass') });

  it('does not take the other pages, or the score, for something that got worse', async () => {
    crawl(1, { score: 98, rules: onPage(-1) });
    crawl(40, { score: 70, rules: onPage(7) });
    for (const gate of [{ failOnRegression: true }, { failOnNewIssues: true }, both]) expect((await cli(gate)).code).toBe(0);
    const { code, out, err } = await cli({ ...both, json: true });
    expect(code).toBe(0);
    // stdout stays one JSON document
    expect(JSON.parse(out).scoreDelta).toBe(-28);
    expect(err).toContain('reads only the 1 page in both');
  });

  it('fails when a page of both got worse, and names the check', async () => {
    crawl(1, { rules: onPage(-1) });
    crawl(40, { rules: onPage(0) });
    for (const gate of [{ failOnRegression: true }, { failOnNewIssues: true }]) {
      const { code, out } = await cli(gate);
      expect(code).toBe(1);
      expect(out).toContain('worse in core-title-present');
    }
  });

  it('leaves out a check that only the whole crawl can answer', async () => {
    crawl(1, { rules: { 'core-title-unique': () => 'pass' } });
    crawl(40, { rules: { 'core-title-unique': () => 'fail' } });
    expect((await cli(both)).code).toBe(0);
  });

  it('has no verdict when no page is in both', async () => {
    crawl(1, { from: 100 });
    const now = crawl(40);
    const { code, err } = await cli({ ...both, json: true });
    expect(code).toBe(2);
    expect(err).toContain(`seomator compare --from <auditId> --to ${now}`);
    // Without a gate it is a comparison like any other
    expect((await cli()).code).toBe(0);
  });

  it('reads a pair asked for by name as it always did', async () => {
    const cut = crawl(1, { score: 98 });
    const now = crawl(40, { score: 70 });
    expect((await cli({ from: cut, to: now, failOnRegression: true })).code).toBe(1);
  });
});

describe('with only audits of the other kind', () => {
  it('exits 2 with the one command that compares them, gates and all', async () => {
    const whole = crawl(40);
    const page = crawl(1, { crawled: false });
    const { code, out } = await cli({ json: true, failOnRegression: true });
    expect(code).toBe(2);
    expect(JSON.parse(out)).toMatchObject({ code: 'nothing-to-compare', hint: `seomator compare --from ${whole} --to ${page} --fail-on-regression` });
    expect((await cli({ from: whole, to: page })).code).toBe(0);
    expect((await mcp({ a: page })).hint).toContain(`b ${whole}`);
  });
});

describe('compare --trend', () => {
  const rows = (out: string) => out.split('\n').filter((line) => line.includes('█'));

  it('takes no difference between a crawl and one page, and says of what each score is', async () => {
    crawl(40, { score: 96 });
    crawl(1, { score: 99, crawled: false });
    crawl(41, { score: 95 });
    crawl(1, { score: 97, crawled: false });
    const lines = rows((await cli({ trend: true })).out);
    expect(lines.map((line) => /[▲▼=] .*?([+-]?\d+)/.exec(line)?.[1] ?? null)).toEqual([null, null, '-1', '-2']);
    expect(lines.map((line) => (line.includes('one page') ? 'page' : /crawl, \d+ pages/.exec(line)?.[0]))).toEqual(['crawl, 40 pages', 'page', 'crawl, 41 pages', 'page']);
    const { trend } = JSON.parse((await cli({ trend: true, json: true })).out);
    expect(trend.map((point: { crawl: boolean }) => point.crawl)).toEqual([true, false, true, false]);
  });

  it('passes over a crawl that read far less, as the comparison does', async () => {
    crawl(40, { score: 90 });
    crawl(1, { score: 98 });
    crawl(41, { score: 91 });
    expect(rows((await cli({ trend: true })).out).at(-1)).toContain('+1');
  });
});
