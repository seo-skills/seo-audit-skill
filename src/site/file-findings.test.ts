/**
 * The checks that read the run's own look at its files, from the request to
 * the stored finding, without a render. And the page list of a finding: an
 * address in it has to open, so it is the one the crawl asked for.
 */
import { afterEach, beforeEach, expect, it } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Auditor, type AuditorOptions } from '../audit/auditor.js';
import { saveAuditToDatabase } from '../storage/save-audit.js';
import { listRuleFindingPages } from '../storage/audits-db/finding-pages.js';
import { AuditsDatabase } from '../storage/audits-db/index.js';

const OVER_2_MB = Buffer.alloc(2_300_000, 'a{b:c}\n');
const PAGES = ['/', '/de/', '/en/'];
let server: http.Server;
let base: string;

const html = (path: string) =>
  `<!doctype html><html lang="en"><head><title>Page ${path}</title>` +
  '<link rel="alternate" hreflang="en" href="/en/"><link rel="alternate" hreflang="de" href="/de/">' +
  '<link rel="stylesheet" href="/big.css"><link rel="stylesheet" href="/old.css"><script src="/widget.js"></script></head>' +
  `<body><h1>Page ${path}</h1><p>${`Words of ${path}. `.repeat(30)}</p><a href="/en/">English</a> <a href="/de/">Deutsch</a></body></html>`;
const MOVED: Record<string, string> = { '/old.css': '/new.css', '/widget.js': '/widget.0f3a9c1d.js' };
const FILES: Record<string, [type: string, body: string | Buffer]> = {
  '/big.css': ['text/css', OVER_2_MB],
  '/new.css': ['text/css', 'a{}'],
  '/widget.0f3a9c1d.js': ['text/javascript', 'let a = 1;'],
};

beforeEach(async () => {
  server = http.createServer((req, res) => {
    const path = req.url!;
    const send = (status: number, type: string, body: string | Buffer = '', headers: Record<string, string> = {}) => void res.writeHead(status, { 'content-type': type, ...headers }).end(req.method === 'HEAD' ? undefined : body);
    if (PAGES.includes(path)) return send(200, 'text/html', html(path));
    if (MOVED[path]) return send(301, 'text/plain', '', { location: MOVED[path] });
    const file = FILES[path];
    return file ? send(200, ...file) : send(404, 'text/plain', 'gone');
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(() => new Promise((done) => server.close(done)));

/** What a crawl without a render stored for a rule: the pages it warns on, and the details of the first */
async function stored(options: AuditorOptions = {}) {
  const auditor = new Auditor({ perHostDelayMs: 0, delayMs: 0, measureCwv: false, ...options });
  const result = await auditor.auditWithCrawl(`${base}/`, PAGES.length, 3);
  const db = AuditsDatabase.open(':memory:');
  const { auditId } = saveAuditToDatabase(result, { db, pages: auditor.getPageRecords(), files: auditor.getPageFiles() });
  const id = db.getDb().prepare('SELECT id FROM audits WHERE audit_id = ?').pluck().get(auditId) as number;
  const findings = result.categoryResults.flatMap(({ results }) => results);
  return (ruleId: string) => ({
    pages: listRuleFindingPages(db.getDb(), id, ruleId, ['warn'], 9, 0).pages.map(({ url }) => url.slice(base.length)).sort(),
    details: findings.find((one) => one.ruleId === ruleId && one.status === 'warn')?.details as Record<string, unknown> | undefined,
  });
}

it('are measured in a crawl without a render, stored and reported', async () => {
  const of = await stored();
  expect(of('redirect-resource-once').pages).toEqual(PAGES);
  // Not the script: its target is one build of it
  expect(of('redirect-resource-once').details).toMatchObject({ redirectedCount: 1, resources: [{ url: `${base}/old.css`, redirectsTo: `${base}/new.css` }] });
  expect(of('perf-download-weight').pages).toEqual(PAGES);
  expect(of('perf-download-weight').details).toMatchObject({ oversized: [{ url: `${base}/big.css`, decodedBytes: OVER_2_MB.length }] });
});

it.each(['redirect-resource-once', 'perf-download-weight'])('are measured when %s is the only check about files', async (ruleId) => {
  // Named here and not read from the list of file rules: a rule missing there would then stay on
  const others = ['redirect-resource-broken', 'redirect-resource-chain', 'redirect-resource-loop', 'redirect-resource-once', 'perf-download-weight'].filter((id) => id !== ruleId);
  const of = await stored({ disableRules: others });
  expect(of(ruleId).pages).toEqual(PAGES);
});

it('a page is listed at the address the crawl asked for, slash and all', async () => {
  const { details } = (await stored({ categories: ['i18n'] }))('i18n-hreflang-x-default-missing');
  expect(details!['pages']).toEqual(PAGES.map((path) => base + path));
  for (const url of details!['pages'] as string[]) expect((await fetch(url)).status).toBe(200);
});
