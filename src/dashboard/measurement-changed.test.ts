/**
 * Two audits of pages nobody touched, read by two versions of a rule: every
 * surface says that the measurement changed, and none of the numbers or exit
 * codes there were before is another. Also several rules in one call.
 */
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import '../rules/loader.js';
import { runCompare, type CompareOptions } from '../commands/compare.js';
import { createMcpServer } from '../mcp/server.js';
import { HtmlRecorder } from '../storage/html-recorder.js';
import { getAuditsDatabase } from '../storage/index.js';
import { makeAuditResult } from '../storage/audits-db/test-fixtures.js';
import { saveAuditToDatabase } from '../storage/save-audit.js';
import type { RuleStatus } from '../types.js';
import { createReadRoutes } from './api.js';
import { DEFAULT_CAPABILITIES } from './audit-session.js';
import { compareChangedPages, compareChanges, compareStored } from './comparison.js';
import { projectSettings } from './project-settings.js';
import { createServer } from './server.js';

const SITE = 'https://lamps.test/';
const ALL = Array.from({ length: 6 }, (_, i) => `${SITE}p${i}`);
const [WORDS, STUFFED, HEADER] = ['content-word-count', 'content-keyword-stuffing', 'security-hsts'];
const first = (n: number, status: RuleStatus = 'warn') => ALL.map((pageUrl, i) => ({ pageUrl, status: i < n ? status : ('pass' as const) }));

function save(rules: Record<string, number>): string {
  const spec = { content: Object.fromEntries(Object.entries(rules).filter(([id]) => id !== HEADER).map(([id, n]) => [id, first(n)])), security: { [HEADER]: first(rules[HEADER]!) } };
  const pages = ALL.map((url, position) => ({
    position, url, finalUrl: null, state: 'audited' as const, statusCode: 200, firstStatus: 200, redirects: 0, redirectTarget: null, error: null, contentType: 'text/html', depth: 1,
    indexability: 'indexable' as const, indexabilityReason: null, nofollow: false, title: 't', description: null, h1: null, canonical: null, lang: 'en', pageKind: null, wordCount: 100 + rules[WORDS]!,
    responseMs: 1, sizeBytes: 1, images: 0, inlinks: 0, outlinks: 0, externalLinks: 0, inSitemap: null, contentHash: null, mainHash: null, render: 'off' as const, lcpMs: null, cls: null, inpMs: null,
    fcpMs: null, ttfbMs: null, tbtMs: null, domNodes: 1, metrics: {},
  }));
  const { auditId } = saveAuditToDatabase(makeAuditResult(ALL[0]!, spec, 80), { run: { crawl: true, scoringVersion: 9 } as never, pages });
  const recorder = HtmlRecorder.begin(getAuditsDatabase().html, { save: true, rendered: false, crawlsPerSite: 9, maxBytes: 1e9 }, { auditId, url: SITE, crawl: true })!;
  for (const url of ALL) recorder.add(url, () => ({ source: `<p>${url}</p>` }));
  recorder.finish();
  return auditId;
}

let before: string;
let after: string;
let mcp: Client;
let server: Server;
const TOKEN = 'token-for-tests';
const request = (path: string) => fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`, { headers: { 'X-SEOmator-Token': TOKEN } });
afterAll(() => void server.close());
beforeAll(async () => {
  const routes = createReadRoutes({ db: getAuditsDatabase, capabilities: DEFAULT_CAPABILITIES, startedAt: 0, invocation: 'global', projectSettings: () => projectSettings(), routes: () => [] });
  server = createServer({ routes, token: TOKEN }).server;
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  before = save({ [WORDS]: 5, [STUFFED]: 0, [HEADER]: 4 });
  after = save({ [WORDS]: 2, [STUFFED]: 1, [HEADER]: 0 });
  const [mine, theirs] = InMemoryTransport.createLinkedPair();
  await createMcpServer({ allowPrivate: false, allowHosts: [] }).connect(theirs);
  mcp = new Client({ name: 'test', version: '1.0.0' });
  await mcp.connect(mine);
});

const call = async (args: Record<string, unknown>): Promise<any> => {
  const answer = (await mcp.callTool({ name: 'compare_audits', arguments: { a: after, b: before, ...args } })) as { content: Array<{ text: string }> };
  return JSON.parse(answer.content[0]!.text);
};
async function cli(options: Partial<CompareOptions> = {}) {
  const lines: string[] = [];
  vi.spyOn(console, 'log').mockImplementation((...args) => void lines.push(args.join(' ')));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  await runCompare(undefined, { json: false, trend: false, failOnRegression: false, from: before, to: after, ...options });
  vi.restoreAllMocks();
  const code = Number(process.exitCode ?? 0);
  process.exitCode = undefined;
  return { code, out: lines.join('\n') };
}

const SAID = 'the page did not change; the measurement did';

describe('a measurement that changed', () => {
  it('is a notice that leaves the two comparable, on every surface', async () => {
    const { notices, comparable, scoreDelta } = compareStored(getAuditsDatabase(), after, before)!;
    expect(comparable).toBe(true);
    expect(notices).toEqual([{ code: 'measurement-changed', material: false, message: expect.stringContaining(SAID) }]);
    const json = JSON.parse((await cli({ json: true })).out);
    expect(json).toMatchObject({ notices, comparable, scoreDelta, changes: { sameHtml: { pages: 6, unknown: 0 } } });
    expect(await call({})).toMatchObject({ notices, changes: { sameHtml: { pages: 6 } } });
    const { out } = await cli();
    expect(out).toContain(SAID);
    expect(out).toMatch(/content-word-count resolved on 3 pages, and on no other page/);
    expect(out).not.toMatch(/security-hsts resolved on/);
    // What fails a build is what it was: the issue is on a page where it was not
    expect((await cli({ failOnNewIssues: true })).code).toBe(1);
  });

  it('counts the pages that carry the mark, by rule and in all', () => {
    const { issues, sameHtml } = compareChanges(getAuditsDatabase(), after, before)!;
    const { pages } = compareChangedPages(getAuditsDatabase(), after, before, { limit: -1 })!;
    expect(pages.filter((page) => page.sameHtml)).toHaveLength(sameHtml.pages);
    expect(issues.find((rule) => rule.ruleId === WORDS)!.sameHtml).toEqual({ appeared: 0, resolved: 3, severity: 0, unknown: 0 });
    expect(pages.filter((page) => page.issues.some((issue) => issue.ruleId === WORDS && issue.sameHtml))).toHaveLength(3);
    expect(issues.find((rule) => rule.ruleId === HEADER)).not.toHaveProperty('sameHtml');
  });

  it('is in the view of one page and in the CSV', async () => {
    expect((await cli({ page: ALL[2]! })).out).toContain('The HTML is the same in both audits');
    expect((await call({ url: ALL[2] })).page).toMatchObject({ html: 'same' });
    const csv = await (await request(`/api/audits/${after}/compare/csv?rows=issues&against=${before}`)).text();
    // The last four columns: appeared, resolved, severity, not known
    expect(csv.split(/\r?\n/).find((line) => line.includes(WORDS))).toMatch(/,0,3,0,0$/);
    expect(csv.split(/\r?\n/).find((line) => line.includes(HEADER))).toMatch(/,,,,$/);
    expect(csv).toContain('Resolved, HTML the same');
    const { total } = (await (await request(`/api/audits/${after}/compare/pages?against=${before}&html=same`)).json()) as { total: number };
    expect(total).toBe(6);
    const any = (await (await request(`/api/audits/${after}/compare/pages?against=${before}&rule=${STUFFED},${HEADER}`)).json()) as { total: number };
    expect(any.total).toBe(4);
  });
});

describe('several rules in one call', () => {
  it('lists each under its own heading, with its own counts and pages', async () => {
    const { out } = await cli({ rule: `${WORDS}, ${HEADER},${WORDS}` });
    const [words, header] = [out.lastIndexOf(`${WORDS} 5 pages → 2 pages: 0 appeared, 3 resolved, 2 still there`), out.lastIndexOf(`${HEADER} 4 pages → 0 pages`)];
    expect(words).toBeGreaterThan(-1);
    expect(header).toBeGreaterThan(words);

    const json = JSON.parse((await cli({ json: true, rule: `${WORDS},${HEADER}` })).out);
    expect(json.byRule.map(({ ruleId, total }: any) => [ruleId, total])).toEqual([[WORDS, 5], [HEADER, 4]]);
    for (const { ruleId, pages } of json.byRule) {
      const one = JSON.parse((await cli({ json: true, rule: ruleId })).out);
      expect(pages, ruleId).toEqual(one.pages.pages);
      expect(one).not.toHaveProperty('byRule');
    }
    // `pages` has those of any of them
    expect(json.pages.total).toBe(5);
  });

  it('refuses a rule neither audit ran, and names every one of them', async () => {
    const { code, out } = await cli({ json: true, rule: `${WORDS},content-nope,links-nope` });
    expect(code).toBe(2);
    expect(JSON.parse(out)).toMatchObject({ code: 'invalid-option', message: expect.stringMatching(/"content-nope".*"links-nope"/) });
    expect((await cli({ json: true, rule: ',' })).code).toBe(2);
  });

  it('is the same over MCP, with the rest of a cut list by rule and cursor', async () => {
    const answer = await call({ ruleIds: [WORDS, HEADER], limit: 2 });
    expect(answer.byRule.map(({ ruleId, issue, pages }: any) => [ruleId, issue.before, pages.total, pages.truncated, pages.pages.length])).toEqual([[WORDS, 5, 5, true, 2], [HEADER, 4, 4, true, 2]]);
    expect(answer).toHaveProperty('notices');
    const rest = await call({ ruleId: WORDS, limit: 10, cursor: answer.byRule[0].pages.cursor });
    expect(rest.pages.pages).toHaveLength(3);
    const known = new Set(answer.byRule[0].pages.pages.map(({ url }: any) => url));
    expect(rest.pages.pages.some(({ url }: any) => known.has(url))).toBe(false);
    expect(await call({ ruleIds: [WORDS, 'content-nope'] })).toMatchObject({ code: 'usage' });
    expect(await call({ ruleIds: [WORDS], ruleId: HEADER })).toMatchObject({ code: 'usage' });
  });
});
