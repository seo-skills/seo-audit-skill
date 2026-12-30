/**
 * A URL that redirects in a loop is a finding inside a crawl and the end of
 * the run at the start URL, with a typed error every surface reports the
 * same way. Driven against a local server.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Auditor } from '../audit/auditor.js';
import { AuditError } from '../shared/errors.js';
import { fetchPage } from './fetcher.js';
import { runAudit } from '../commands/audit.js';
import { createMcpServer } from '../mcp/server.js';
import type { RuleResult } from '../types.js';
import '../rules/loader.js';

const HINT = 'Fix the redirect on the server, then rerun, or audit the URL the page should land on.';

let server: http.Server;
let base: string;
let home: string;

beforeAll(async () => {
  home = mkdtempSync(join(tmpdir(), 'seomator-loops-'));
  process.env['SEOMATOR_HOME'] = home;
  server = http.createServer((req, res) => {
    const path = req.url ?? '/';
    if (path === '/loop-a') return void res.writeHead(301, { location: '/loop-b' }).end();
    if (path === '/loop-b') return void res.writeHead(301, { location: '/loop-a' }).end();
    if (path === '/robots.txt') return void res.writeHead(404).end();
    if (path === '/sitemap.xml') {
      res.writeHead(200, { 'content-type': 'application/xml' });
      return void res.end(
        `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">` +
          `<url><loc>${base}/</loc></url><url><loc>${base}/loop-a</loc></url></urlset>`
      );
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(
      `<!doctype html><html lang="en"><head><title>Loop fixture page</title></head><body><h1>Loops</h1>` +
        `<p>${'Words on the page. '.repeat(30)}</p>${path === '/' ? '<a href="/loop-a">loop</a> <a href="/ok">ok</a>' : ''}</body></html>`
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.close();
  rmSync(home, { recursive: true, force: true });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  process.exitCode = undefined;
});

const results = (categories: Array<{ categoryId: string; results: RuleResult[] }>) =>
  categories.flatMap((c) => c.results.map((r) => ({ ...r, categoryId: c.categoryId })));

describe('a loop inside a crawl', () => {
  it('is scored as a redirect loop on that URL alone, counted apart from the pages', async () => {
    const result = await new Auditor({ measureCwv: false, externalLinks: { enabled: false } }).auditWithCrawl(`${base}/`, 5, 1);
    expect(result.coverage).toMatchObject({ loops: 1, attempted: 3, measured: 2, failed: 0 });
    expect(result.completionState).toBe('completed');

    const onLoop = results(result.categoryResults).filter((r) => r.details?.['pageUrl'] === `${base}/loop-a`);
    expect(onLoop.map((r) => [r.categoryId, r.ruleId, r.status])).toEqual([['redirect', 'redirect-loop', 'fail']]);

    const chains = results(result.categoryResults).find(
      (r) => r.ruleId === 'links-redirect-chains' && r.details?.['pageUrl'] === `${base}/`
    );
    expect(chains?.status).toBe('fail');
    expect(chains?.message).toContain('redirect loop');

    // Listed in the sitemap, the loop reads as a redirect there, never as a
    // fetch that timed out
    const sitemap = results(result.categoryResults).find(
      (r) => r.ruleId === 'crawl-sitemap-non-200' && r.details?.['pageUrl'] === `${base}/`
    );
    expect(sitemap?.details).toMatchObject({ redirectCount: 1, timedOutCount: 0 });
    expect(sitemap?.details?.['redirects']).toEqual([{ url: `${base}/loop-a`, statusCode: 301 }]);
  }, 30000);
});

describe('a loop at the start URL', () => {
  it('stops a page audit and a crawl with a typed error naming the cycle', async () => {
    for (const run of [
      () => new Auditor({ measureCwv: false }).audit(`${base}/loop-a`),
      () => new Auditor({ measureCwv: false }).auditWithCrawl(`${base}/loop-a`, 3, 1),
    ]) {
      const error = await run().then(
        () => null,
        (e: unknown) => e
      );
      expect(error).toBeInstanceOf(AuditError);
      expect(error).toMatchObject({ code: 'redirect-loop', hint: HINT });
      expect((error as Error).message).toContain(`${base}/loop-a -> ${base}/loop-b -> ${base}/loop-a`);
    }
  });

  it('exits 2 with the code in --format json', async () => {
    const stdout: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...args) => void stdout.push(args.join(' ')));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const config = join(home, 'loops.toml');
    writeFileSync(config, '[output]\nsave = false\n');
    await runAudit(`${base}/loop-a`, {
      json: false,
      crawl: false,
      maxPages: 1,
      concurrency: 1,
      timeout: 5000,
      verbose: false,
      refresh: false,
      resume: false,
      save: false,
      format: 'json',
      config,
    });
    expect(process.exitCode).toBe(2);
    expect(JSON.parse(stdout.join('\n'))).toMatchObject({ error: true, code: 'redirect-loop', hint: HINT });
  });

  it('fails the MCP run with the same code', async () => {
    const config = join(home, 'loops-mcp.toml');
    writeFileSync(config, '[output]\nsave = false\n');
    const mcp = createMcpServer({ allowPrivate: false, allowHosts: [new URL(base).host], config });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await mcp.connect(serverTransport);
    const client = new Client({ name: 'test', version: '1.0.0' });
    await client.connect(clientTransport);
    const reply = (await client.callTool({ name: 'audit_url', arguments: { url: `${base}/loop-a`, waitS: 25 } })) as {
      content: Array<{ text: string }>;
    };
    expect(JSON.parse(reply.content[0].text)).toMatchObject({ state: 'failed', error: { code: 'redirect-loop', hint: HINT } });
  }, 30000);
});

describe('a redirect chain that never ends', () => {
  it('is cut at 20 hops, and the cycle it reports carries no credentials', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const n = Number(new URL(String(input instanceof Request ? input.url : input)).pathname.slice(1));
        return new Response(null, { status: 302, headers: { location: `https://user:secret@example.com/${n + 1}` } });
      })
    );
    const error = await fetchPage('https://example.com/0', 5000, { trackRedirects: true }).then(
      () => null,
      (e: unknown) => e as AuditError
    );
    expect(error).toMatchObject({ code: 'too-many-redirects' });
    expect(error!.message).not.toContain('secret');
    const cycle = error!.message.slice(error!.message.indexOf(': ') + 2).split(' -> ');
    // The start URL and 20 hops after it
    expect(cycle).toHaveLength(21);
    expect(cycle[20]).toBe('https://example.com/20');
    expect(cycle.every((url) => !url.includes('@'))).toBe(true);
  });
});
