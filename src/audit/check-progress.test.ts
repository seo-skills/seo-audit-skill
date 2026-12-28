/** A crawl whose link checks wait on a host says so while it waits: the host, why, and how far the checks are. */
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, it } from 'vitest';
import type { AuditResult, ExternalLinksExtras } from '../types.js';
import { allResults } from '../testing/test-results.js';
import { Auditor, type LinkCheckProgress } from './auditor.js';

const servers: http.Server[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    server.close();
  }
});

async function serve(listener: http.RequestListener): Promise<number> {
  const server = http.createServer(listener);
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return (server.address() as AddressInfo).port;
}

it('names the host that refuses and the one that is silent, and reports their links as not verified', async () => {
  const refusing = `http://localhost:${await serve((_req, res) => void res.writeHead(429, { 'retry-after': '3600' }).end())}`;
  const silent = `http://localhost:${await serve(() => {})}`;
  const links = (base: string, count: number) => Array.from({ length: count }, (_, i) => `<a href="${base}/${i}">Link ${i}</a>`).join(' ');
  const port = await serve((req, res) => {
    if (req.url !== '/' && !req.url!.startsWith('/files/')) return void res.writeHead(404).end();
    res.writeHead(200, { 'content-type': req.url === '/' ? 'text/html; charset=utf-8' : 'application/pdf' });
    res.end(`<!doctype html><html lang="en"><head><title>Home</title></head><body><h1>Home</h1>${links('/files', 9)}${links(refusing, 12)}${links(silent, 12)}</body></html>`);
  });
  const told: LinkCheckProgress[] = [];
  const waiting: string[] = [];
  const auditor = new Auditor({
    categories: ['links'],
    maxRetryAfterMs: 1_500,
    externalLinks: { timeoutMs: 700 },
    onLinkChecks: (progress) => told.push(progress),
    onWaiting: ({ host }) => waiting.push(host),
  });
  const result: AuditResult = await auditor.auditWithCrawl(`http://127.0.0.1:${port}/`, 1, 2);

  const hostOf = (url: string) => new URL(url).host;
  const during = told.slice(0, -1);
  expect(during.length).toBeGreaterThan(0);
  const waits = during.flatMap((progress) => progress.waits);
  expect(waits).toContainEqual({ host: hostOf(refusing), reason: 'rate-limited', status: 429, until: expect.any(Number) });
  expect(waits).toContainEqual(expect.objectContaining({ host: hostOf(silent), reason: 'no-answer' }));
  expect(during[0]!.parts).toEqual([
    { kind: 'own-links', checked: 9, total: 9 },
    { kind: 'external-links', checked: expect.any(Number), total: 24 },
  ]);
  const last = told.at(-1)!;
  expect(last).toMatchObject({ done: true, waits: [] });
  expect(last.parts[1]).toEqual({ kind: 'external-links', checked: 24, total: 24 });
  expect(last.givenUp).toContainEqual({ host: hostOf(refusing), reason: 'refused', status: 429 });
  expect(last.givenUp).toContainEqual({ host: hostOf(silent), reason: 'silent' });
  // Said once: the progress names the wait, so `onWaiting` does not
  expect(waiting).toEqual([]);

  const external = result.extras!['externalLinks'] as ExternalLinksExtras;
  expect(external).toMatchObject({ checked: 24, broken: 0, couldNotVerify: 24 });
  const rule = allResults(result).find((each) => each.ruleId === 'links-external-valid');
  expect(rule?.status).not.toBe('fail');
  const crawl = result.extras!['crawl'] as { givenUpHosts: Array<{ host: string; notAsked: number }> };
  expect(crawl.givenUpHosts.map(({ host }) => host).sort()).toEqual([hostOf(refusing), hostOf(silent)].sort());
}, 20_000);

it('asks a link of the site once more when it got no answer, and judges it by what it says then', async () => {
  let asked = 0;
  const port = await serve((req, res) => {
    if (req.url === '/dogs' && ++asked <= 2) return;
    if (req.url !== '/' && req.url !== '/dogs' && req.url !== '/cats') return void res.writeHead(404).end();
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><html lang="en"><head><title>Home</title></head><body><h1>Home</h1><a href="/cats">Cats</a> <a href="/dogs">Dogs</a></body></html>');
  });
  const auditor = new Auditor({ categories: ['links'], externalLinks: { timeoutMs: 300 }, urlFilter: { exclude: ['**/dogs', '**/cats'] }, includePassed: true });
  const result = await auditor.auditWithCrawl(`http://127.0.0.1:${port}/`, 1, 2);
  expect(asked).toBe(3);
  expect(allResults(result).find((each) => each.ruleId === 'links-broken-internal')).toMatchObject({ status: 'pass', details: { totalChecked: 2 } });
}, 20_000);

it('stops asking again when the links that got no answer still get none', async () => {
  let asked = 0;
  let inChecks = 0;
  const port = await serve((req, res) => {
    if (req.url!.startsWith('/dead')) return void asked++;
    if (req.url !== '/' && !req.url!.startsWith('/ok')) return void res.writeHead(404).end();
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    const links = Array.from({ length: 30 }, (_, i) => `<a href="/dead${i}">Dead ${i}</a> <a href="/ok${i}">Ok ${i}</a>`).join(' ');
    res.end(`<!doctype html><html lang="en"><head><title>Home</title></head><body><h1>Home</h1>${links}</body></html>`);
  });
  const auditor = new Auditor({ categories: ['links'], externalLinks: { timeoutMs: 60 }, urlFilter: { exclude: ['**/dead*', '**/ok*'] }, onLinkChecks: ({ done }) => void (done && (inChecks = asked)) });
  const result = await auditor.auditWithCrawl(`http://127.0.0.1:${port}/`, 1, 2);
  // A HEAD and a GET for each of the 30, then for at most eight of them
  expect(inChecks).toBeGreaterThan(60);
  expect(inChecks).toBeLessThanOrEqual(76);
  expect(allResults(result).find((each) => each.ruleId === 'links-broken-internal')).toMatchObject({ status: 'not-measured', details: { uncheckedCount: 30 } });
  expect((result.extras!['crawl'] as { givenUpHosts?: unknown }).givenUpHosts).toBeUndefined();
}, 20_000);
