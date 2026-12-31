/**
 * A crawl is compared with the crawl before it and one page with one page, on
 * the command line, over HTTP and over MCP. The desktop app's handlers are
 * checked beside the others of theirs, in `electron/main/db-bridge.test.ts`.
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
import { makeAuditResult, type RuleSpec } from '../storage/audits-db/test-fixtures.js';
import { saveAuditToDatabase } from '../storage/save-audit.js';
import { createReadRoutes } from './api.js';
import { DEFAULT_CAPABILITIES } from './audit-session.js';
import { compareStored } from './comparison.js';
import { projectSettings } from './project-settings.js';
import { listAudits, listDomains } from './queries.js';
import { createServer } from './server.js';

const SITE = 'https://shop.test/';
const TOKEN = 'token-for-tests';
const crawled = (status: 'pass' | 'fail'): RuleSpec => ({ core: { 'core-title-present': [SITE, `${SITE}a`].map((pageUrl) => ({ pageUrl, status })) } });
const onePage: RuleSpec = { core: { 'core-title-present': [{ pageUrl: SITE, status: 'pass' }] } };

let home: string;
let server: Server;
beforeAll(async () => {
  const routes = createReadRoutes({ db: getAuditsDatabase, capabilities: DEFAULT_CAPABILITIES, startedAt: 0, invocation: 'global', projectSettings: () => projectSettings(), routes: () => [] });
  server = createServer({ routes, token: TOKEN }).server;
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
});
afterAll(() => void server.close());
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'seomator-kind-'));
  process.env['SEOMATOR_HOME'] = home;
});
afterEach(() => {
  closeAuditsDatabase();
  delete process.env['SEOMATOR_HOME'];
  rmSync(home, { recursive: true, force: true });
  process.exitCode = undefined;
  vi.restoreAllMocks();
});

const save = (spec: RuleSpec, score: number, run: Record<string, unknown> | undefined = { crawl: spec !== onePage, scoringVersion: 9 }) =>
  saveAuditToDatabase(makeAuditResult(SITE, spec, score), { db: getAuditsDatabase(), ...(run && { run: run as never }) });

async function cli(target: string | undefined, options: Partial<CompareOptions> = {}) {
  const out: string[] = [];
  const keep = (text: unknown) => void out.push(String(text));
  vi.spyOn(console, 'log').mockImplementation(keep);
  vi.spyOn(console, 'error').mockImplementation(keep);
  vi.spyOn(process.stdout, 'write').mockImplementation((text) => (keep(text), true));
  await runCompare(target, { json: true, trend: false, failOnRegression: false, ...options });
  vi.restoreAllMocks();
  const code = process.exitCode ?? 0;
  process.exitCode = undefined;
  return { code, json: JSON.parse(out.join('')) };
}

async function http(path: string) {
  const { port } = server.address() as AddressInfo;
  return (await fetch(`http://127.0.0.1:${port}${path}`, { headers: { 'X-SEOmator-Token': TOKEN } })).json() as Promise<any>;
}

async function mcp(name: string, args: Record<string, unknown>) {
  const [mine, theirs] = InMemoryTransport.createLinkedPair();
  await createMcpServer({ allowPrivate: false, allowHosts: [] }).connect(theirs);
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(mine);
  const answer = (await client.callTool({ name, arguments: args })) as { content: Array<{ text: string }> };
  await client.close();
  return JSON.parse(answer.content[0]!.text);
}

const wire = (value: unknown) => JSON.parse(JSON.stringify(value));

describe('a crawl, one page, and a crawl', () => {
  it('compares the third with the first, the same on every surface', async () => {
    const first = save(crawled('pass'), 70);
    const page = save(onePage, 95);
    const third = save(crawled('fail'), 64);
    expect([page.previousAuditId, third.previousAuditId]).toEqual([null, first.auditId]);

    const expected = wire(compareStored(getAuditsDatabase(), third.auditId));
    expect(expected).toMatchObject({ previous: { auditId: first.auditId }, scoreDelta: -6, notices: [] });
    expect(await http(`/api/audits/${third.auditId}/compare`)).toEqual(expected);
    expect(await mcp('compare_audits', { a: third.auditId })).toMatchObject(expected);
    const { code, json } = await cli('shop.test');
    expect(code).toBe(0);
    expect(json).toMatchObject({ previous: { auditId: first.auditId }, current: { auditId: third.auditId }, scoreDelta: -6 });

    // The change of each row of the list is the one Compare opens on. The command closed the database
    const db = getAuditsDatabase();
    const list = wire(listAudits(db));
    expect(list.map((audit: any) => [audit.auditId, audit.crawl, audit.change, audit.scoringModelChanged])).toEqual([
      [third.auditId, true, -6, false],
      [page.auditId, false, null, null],
      [first.auditId, true, null, null],
    ]);
    expect(await http('/api/audits')).toEqual(list);
    expect(await mcp('list_audits', {})).toEqual(list);
    for (const audit of list) expect(audit.change).toBe(compareStored(db, audit.auditId)?.scoreDelta ?? null);

    const [site] = listDomains(db);
    expect(site).toMatchObject({ scoreDelta: -6, scoringModelChanged: false, regressedRules: 1, improvedRules: 0, sparkline: [70, 95, 64] });
    expect(site!.trend.map((point) => point.score)).toEqual([70, 64]);
    expect(await http('/api/domains')).toEqual(wire([site]));
  });

  it('gates on the crawl before it, not on the page between them', async () => {
    save(crawled('pass'), 70);
    const page = save(onePage, 60);
    save(crawled('fail'), 65);
    // Down from 70, though up from the page's 60
    expect((await cli('shop.test', { failOnRegression: true })).code).toBe(1);
    // The page named is compared as before, with its verdict, under a notice that does not change it
    const named = await cli('shop.test', { failOnRegression: true, against: page.auditId });
    expect(named.json).toMatchObject({ comparable: true, scoreDelta: 5, notices: [{ code: 'different-kind', material: false }] });
  });
});

describe('with no earlier audit of the kind', () => {
  it('has nothing to compare yet, and says how to choose one', async () => {
    const crawl = save(crawled('pass'), 70);
    const page = save(onePage, 95);
    const { code, json } = await cli('shop.test');
    expect(code).toBe(2);
    expect(json).toMatchObject({ code: 'nothing-to-compare', message: expect.stringContaining('Nothing to compare yet'), hint: expect.stringContaining(crawl.auditId) });
    expect(await http(`/api/audits/${page.auditId}/compare`)).toBeNull();
    expect(await mcp('compare_audits', { a: page.auditId })).toMatchObject({ code: 'nothing-to-compare' });
    expect((await mcp('compare_audits', { a: page.auditId, b: crawl.auditId })).notices).toMatchObject([{ code: 'different-kind' }]);
    expect(listDomains(getAuditsDatabase())[0]).toMatchObject({ scoreDelta: null, scoringVersions: null, scoringModelChanged: false, regressedRules: null, trend: [{ score: 95 }] });
  });
});

describe('the change of an audit', () => {
  it('works out what a comparison stored with an audit of another kind does not say', () => {
    const first = save(crawled('pass'), 70);
    const page = save(onePage, 95);
    const third = save(crawled('fail'), 64);
    const db = getAuditsDatabase();
    // As a build that compared with whatever came before stored it
    db.getDb().prepare('DELETE FROM audit_comparisons').run();
    db.recordComparison(third.id, page.id);
    expect(listDomains(db)[0]).toMatchObject({ scoreDelta: -6, regressedRules: 1 });
    expect(db.getComparison(third.id)!.previousAuditId).toBe(page.id);
    expect(first.id).not.toBe(page.id);
  });

  it('is null for an audit that did not complete, and says when the model changed', () => {
    save(crawled('pass'), 70, { crawl: true, scoringVersion: 8 });
    const cut = save(crawled('pass'), 40);
    const db = getAuditsDatabase();
    db.getDb().prepare("UPDATE audits SET status = 'interrupted' WHERE audit_id = ?").run(cut.auditId);
    save(crawled('pass'), 75);
    expect(listAudits(db, { status: 'all' }).map(({ change, scoringModelChanged }) => [change, scoringModelChanged])).toEqual([[5, true], [null, null], [null, null]]);
  });

  it('tells the kinds apart by their pages in an audit that kept no options, and trends over seven', () => {
    const scores = [50, 51, 52, 53, 54, 55, 56, 57];
    for (const score of scores) {
      save(crawled('pass'), score, undefined);
      save(onePage, 90, undefined);
    }
    save(crawled('pass'), 58, undefined);
    const [site] = listDomains(getAuditsDatabase());
    expect(site).toMatchObject({ scoreDelta: 1, latest: { crawl: true, change: 1 } });
    expect(site!.trend.map((point) => point.score)).toEqual([52, 53, 54, 55, 56, 57, 58]);
    expect(site!.sparkline).toHaveLength(10);
  });
});
