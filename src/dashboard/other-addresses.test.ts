/**
 * A page whose broken link or image was swapped for another fails the same
 * check in both crawls. Compare says which address is new, on every surface,
 * and says nothing of a page where only the words of a check moved.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'csv-parse/sync';
import '../rules/loader.js';
import { Auditor } from '../audit/auditor.js';
import { runCompare, type CompareOptions } from '../commands/compare.js';
import { AuditWriter } from '../storage/audit-writer.js';
import { closeAuditsDatabase, getAuditsDatabase } from '../storage/index.js';
import type { PageChange, PageIssueRow } from '../storage/audits-db/crawl-diff-model.js';
import { createReadRoutes } from './api.js';
import { DEFAULT_CAPABILITIES } from './audit-session.js';
import { compareChangedPages, compareChanges, comparePage } from './comparison.js';
import { projectSettings } from './project-settings.js';
import { createServer } from './server.js';

const links = (...paths: string[]) => paths.map((path) => `<a href="/${path}">Go to ${path}</a>`).join(' ');
const many = (from: number, to: number) => links(...Array.from({ length: to - from }, (_, i) => `many-${from + i}`));
/** What each page holds in the first crawl and in the second */
const BODIES: Record<string, [string, string]> = {
  '': [links('swap', 'more', 'picture', 'hash', 'cut', 'same', 'fewer', 'refused', 'broke'), links('swap', 'more', 'picture', 'hash', 'cut', 'same', 'fewer', 'refused', 'broke')],
  swap: [links('old'), links('new')],
  more: [links('m1', 'm2'), links('m1', 'm2', 'm3', 'm4')],
  picture: ['<img src="/old.png" alt="A widget">', '<img src="/new.png" alt="A widget">'],
  hash: ['<a href="#before">Down</a>', '<a href="#after">Down</a>'],
  // Twelve broken links, of which a finding keeps ten; the last one changes
  cut: [many(0, 12), many(1, 13)],
  // The words of the check move with the number of links, the broken one does not
  same: [links('gone'), links('gone', 'swap', 'more')],
  fewer: [links('f1', 'f2'), links('f1')],
  // Refused in the first crawl, so it may have been gone already
  refused: [links('gone', 'maybe'), links('gone', 'maybe')],
  // The page did not change; what it links to did
  broke: [links('gone', 'later-gone'), links('gone', 'later-gone')],
};

let site: http.Server;
let api: http.Server;
let base: string;
let home: string;
let previousHome: string | undefined;
let second = 0;
let first: string;
let after: string;

function answer(req: http.IncomingMessage, res: http.ServerResponse) {
  const path = new URL(req.url ?? '/', base).pathname.slice(1);
  // In the third crawl two broken links are taken away, and nothing else changes
  const body = path === 'later-gone' && !second ? '' : path === 'more' && second === 2 ? links('m1', 'm2') : BODIES[path]?.[Math.min(second, 1)];
  const status = body !== undefined ? 200 : path === 'maybe' && !second ? 403 : 404;
  res
    .writeHead(status, { 'content-type': 'text/html; charset=utf-8' })
    .end(`<!doctype html><html lang="en"><head><title>Widgets ${path || 'home'}</title></head><body><main><h1>Widgets ${path}</h1><p>About ${path || 'home'}.</p>${body ?? ''}</main></body></html>`);
}

async function crawl(): Promise<string> {
  const run = { crawl: true, maxPages: 50, concurrency: 3, measureCwv: false, mobile: false, simulateInteraction: false, categories: ['links', 'images'], timeout: 30_000 };
  const writer = AuditWriter.begin(base, { db: getAuditsDatabase(), run });
  // Without the checks that time a response, which would come and go with the load of the machine
  const auditor = new Auditor({ categories: ['links', 'images'], perHostDelayMs: 0, delayMs: 0, measureCwv: false, externalLinks: { enabled: false }, recorder: writer });
  const result = await auditor.auditWithCrawl(base, 50, 3);
  return writer.complete(result, { site: auditor.getSiteFiles() }).auditId;
}

async function cli(options: Partial<CompareOptions> = {}): Promise<{ text: string; exitCode: number }> {
  const lines: string[] = [];
  const spies = (['log', 'error'] as const).map((name) => vi.spyOn(console, name).mockImplementation((...args: unknown[]) => void lines.push(args.join(' '))));
  try {
    await runCompare(undefined, { from: first, to: after, json: false, trend: false, failOnRegression: false, ...options });
  } finally {
    spies.forEach((spy) => spy.mockRestore());
  }
  const exitCode = Number(process.exitCode ?? 0);
  process.exitCode = undefined;
  return { text: lines.join('\n'), exitCode };
}

const get = async (path: string) => {
  const { port } = api.address() as AddressInfo;
  return fetch(`http://127.0.0.1:${port}/api/audits/${after}/compare${path}`, { headers: { 'X-SEOmator-Token': 'token-for-tests' } });
};

beforeAll(async () => {
  home = mkdtempSync(join(tmpdir(), 'seomator-addresses-'));
  previousHome = process.env['SEOMATOR_HOME'];
  process.env['SEOMATOR_HOME'] = home;
  site = http.createServer(answer);
  await new Promise<void>((done) => site.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(site.address() as AddressInfo).port}/`;
  first = await crawl();
  second = 1;
  after = await crawl();
  const routes = createReadRoutes({ db: getAuditsDatabase, capabilities: DEFAULT_CAPABILITIES, startedAt: 0, invocation: 'global', projectSettings: () => projectSettings(), routes: () => [] });
  api = createServer({ routes, token: 'token-for-tests' }).server;
  await new Promise<void>((done) => api.listen(0, '127.0.0.1', done));
}, 60_000);

afterAll(() => {
  site?.close();
  api?.close();
  closeAuditsDatabase();
  if (previousHome === undefined) delete process.env['SEOMATOR_HOME'];
  else process.env['SEOMATOR_HOME'] = previousHome;
  rmSync(home, { recursive: true, force: true });
});

const issueOn = (path: string, ruleId: string): PageIssueRow | undefined => comparePage(getAuditsDatabase(), after, first, `${base}${path}`)!.issues.find((issue) => issue.ruleId === ruleId);
const at = (...paths: string[]) => paths.map((path) => `${base}${path}`);

describe('an issue still there for other addresses', () => {
  it('names what is broken now and what is no longer, and stays "still there"', () => {
    const INTERNAL = 'links-broken-internal';
    expect(issueOn('swap', INTERNAL)).toMatchObject({ change: 'stayed', addresses: { added: at('new'), gone: at('old') } });
    expect(issueOn('more', INTERNAL)!.addresses).toEqual({ added: at('m3', 'm4'), gone: [] });
    expect(issueOn('fewer', INTERNAL)!.addresses).toEqual({ added: [], gone: at('f2') });
    expect(issueOn('broke', INTERNAL)!.addresses).toEqual({ added: at('later-gone'), gone: [] });
    expect(issueOn('picture', 'images-broken')!.addresses).toEqual({ added: at('new.png'), gone: at('old.png') });
    expect(issueOn('hash', 'links-broken-fragment')!.addresses).toEqual({ added: ['#after'], gone: ['#before'] });
  });

  it('compares all the links of a page, not the ten a finding keeps', () => {
    expect(issueOn('cut', 'links-broken-internal')!.addresses).toEqual({ added: at('many-12'), gone: at('many-0') });
  });

  it('says nothing of a message that moved, and does not call a link new that could not be checked before', () => {
    const same = issueOn('same', 'links-broken-internal')!;
    expect(same.beforeMessage).not.toBe(same.afterMessage);
    expect(same.addresses).toEqual({ added: [], gone: [] });
    expect(issueOn('refused', 'links-broken-internal')!.addresses).toEqual({ added: [], gone: [], unknown: 'one of the crawls could not check 1 of the addresses' });
    const changed = compareChangedPages(getAuditsDatabase(), after, first, { kinds: ['issues-addresses'], limit: -1 })!;
    expect(changed.pages.map(({ url }) => url.slice(base.length)).sort()).toEqual(['broke', 'cut', 'fewer', 'hash', 'more', 'picture', 'swap']);
    expect(changed.total).toBe(compareChanges(getAuditsDatabase(), after, first)!.pages.kinds['issues-addresses']);
  });

  it('counts the pages per check, and each number is the length of its list', () => {
    const { issues } = compareChanges(getAuditsDatabase(), after, first)!;
    expect(issues.find((rule) => rule.ruleId === 'links-broken-internal')).toMatchObject({
      appeared: 0, resolved: 0,
      addresses: { pages: 5, pagesWithAdded: 4, pagesUnknown: 1, added: 5, gone: 3, whyUnknown: 'one of the crawls could not check 1 of the addresses' },
    });
    for (const { ruleId, addresses, stayed } of issues) {
      if (!addresses) continue;
      const { pages } = compareChangedPages(getAuditsDatabase(), after, first, { ruleId, kinds: ['issues-addresses'], limit: -1 })!;
      const named = pages.flatMap((page: PageChange) => page.issues.filter((issue) => issue.ruleId === ruleId && issue.addresses));
      expect(named).toHaveLength(addresses.pages);
      expect(addresses.pages + addresses.pagesUnknown).toBeLessThanOrEqual(stayed);
      for (const side of ['added', 'gone'] as const) expect(new Set(named.flatMap((issue) => issue.addresses![side])).size).toBe(addresses[side]);
    }
    expect(issues.filter((rule) => rule.addresses).map((rule) => rule.ruleId).sort()).toEqual(['images-broken', 'links-broken-fragment', 'links-broken-internal']);
  });

  it('fails the gate for new issues, and not when an address only went away', async () => {
    const { text, exitCode } = await cli({ failOnNewIssues: true });
    expect(exitCode).toBe(1);
    expect(text).toContain('Still there, not the same addresses');
    expect(text).toContain('links-broken-internal 5 pages: 5 addresses broken now, 3 no longer; not known on 1 page');
    expect(text).toContain(`broken now: ${base}new`);
    expect((await cli()).exitCode).toBe(0);
    second = 2;
    const third = await crawl();
    const fewer = await cli({ from: after, to: third, failOnNewIssues: true, json: true });
    expect(JSON.parse(fewer.text).changes.issues.find((rule: { ruleId: string }) => rule.ruleId === 'links-broken-internal').addresses).toMatchObject({ pages: 1, pagesWithAdded: 0, added: 0, gone: 2 });
    expect(fewer.exitCode).toBe(0);
    getAuditsDatabase().deleteAudit(third);
    const page = await cli({ page: `${base}cut` });
    expect(page.text).toContain(`broken now: ${base}many-12`);
    expect(page.text).toContain(`no longer: ${base}many-0`);
  });

  it('is the same over HTTP, and in the CSV', async () => {
    const printed = JSON.parse((await cli({ json: true })).text);
    expect(await (await get(`/changes?against=${first}&urls=50000`)).json()).toEqual(printed.changes);
    expect(await (await get(`/pages?against=${first}&limit=200`)).json()).toEqual(printed.pages);
    expect((await (await get(`/pages?against=${first}&kind=issues-addresses`)).json()).total).toBe(7);
    const csv = async (rows: string) => parse(await (await get(`/csv?against=${first}&rows=${rows}`)).text(), { bom: true, columns: true }) as Array<Record<string, string>>;
    expect((await csv('pages')).find((row) => row['URL'] === `${base}swap`)).toMatchObject({ 'Addresses broken now': `${base}new`, 'Addresses no longer broken': `${base}old` });
    expect((await csv('issues')).find((row) => row['Rule id'] === 'links-broken-internal')).toMatchObject({ 'Pages with other broken addresses': '5', 'Addresses broken now': '5', 'Pages where the addresses are not known': '1' });
  });

  // Last: it takes away what an audit of an earlier version does not have
  it('says that it is not known without the links of both audits, and passes the gate', async () => {
    const raw = getAuditsDatabase().getDb();
    raw.prepare('UPDATE audits SET links_state = NULL WHERE audit_id = ?').run(first);
    // Images and fragments are compared from the findings, which such an audit has: left out here, as they do differ
    raw.prepare("DELETE FROM audit_findings WHERE rule_ref IN (SELECT id FROM audit_rules WHERE rule_id IN ('images-broken', 'links-broken-fragment'))").run();
    closeAuditsDatabase();
    const rule = compareChanges(getAuditsDatabase(), after, first)!.issues.find(({ ruleId }) => ruleId === 'links-broken-internal')!;
    expect(rule.addresses).toEqual({ pages: 0, pagesWithAdded: 0, pagesUnknown: rule.stayed, added: 0, gone: 0, whyUnknown: 'the earlier audit did not store every link' });
    expect((await cli({ failOnNewIssues: true })).exitCode).toBe(0);
  });
});
