/**
 * A linked URL that redirects to another host lands on another site's page:
 * the crawl records the redirect, and neither scores that page nor follows
 * its links. A start URL that moves to its www. form still moves the crawl.
 *
 * The fixture hosts resolve to loopback through the mocked resolvers, so no
 * real DNS lookup is made.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

vi.mock('node:dns', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:dns')>();
  const lookup = (host: string, options: unknown, callback?: unknown) => {
    const cb = (typeof options === 'function' ? options : callback) as (...args: unknown[]) => void;
    const opts = (typeof options === 'object' && options) || {};
    if (!['site.test', 'www.site.test', 'help.other.test'].includes(host)) return (real.lookup as (...args: unknown[]) => void)(host, opts, cb);
    process.nextTick(() =>
      (opts as { all?: boolean }).all ? cb(null, [{ address: '127.0.0.1', family: 4 }]) : cb(null, '127.0.0.1', 4)
    );
  };
  return { ...real, default: { ...real, lookup }, lookup };
});
vi.mock('node:dns/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:dns/promises')>();
  const lookup = (async (host: string, options?: { all?: boolean }) => {
    if (!['site.test', 'www.site.test', 'help.other.test'].includes(host)) return real.lookup(host, options as never);
    return options?.all ? [{ address: '127.0.0.1', family: 4 }] : { address: '127.0.0.1', family: 4 };
  }) as typeof real.lookup;
  return { ...real, default: { ...real, lookup }, lookup };
});

const { Auditor } = await import('../audit/auditor.js');
const { Crawler } = await import('./crawler.js');
const { crawlWarnings } = await import('../commands/crawl.js');
const { coverageLine } = await import('../reporters/coverage-line.js');
const { saveAuditToDatabase } = await import('../storage/save-audit.js');
const { getAuditDetail } = await import('../dashboard/queries.js');
const { getAuditsDatabase } = await import('../storage/index.js');
const { createMcpServer } = await import('../mcp/server.js');
const { runWithNetPolicy } = await import('../net/policy.js');
const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
await import('../rules/loader.js');

let server: http.Server;
let port: number;
let home: string;
/** `host path` for every request the fixture answered */
let requests: string[] = [];

const page = (title: string, body: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title} of the fixture site</title></head>` +
  `<body><h1>${title}</h1><p>${'Words on the page. '.repeat(40)}</p>${body}</body></html>`;

beforeAll(async () => {
  home = mkdtempSync(join(tmpdir(), 'seomator-offhost-'));
  process.env['SEOMATOR_HOME'] = home;
  server = http.createServer((req, res) => {
    const host = (req.headers.host ?? '').replace(/:\d+$/, '');
    const path = req.url ?? '/';
    requests.push(`${host} ${path}`);
    const html = (body: string) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(body);
    };
    if (path === '/robots.txt') return void res.writeHead(404).end();
    if (host === 'help.other.test') {
      // Another site, whose relative links would resolve onto the crawl's host
      // if its page were read as the site's own
      return html(page('Help centre', `<a href="/en/a">a</a> <a href="/en/b">b</a> <a href="http://www.site.test:${port}/only-from-help">back</a>`));
    }
    if (host === 'site.test') {
      // One page lives on the bare name; everything else moves to www.
      if (path === '/bare-page') return html(page('Bare page', '<a href="/">Home</a>'));
      res.writeHead(301, { location: `http://www.site.test:${port}${path}` });
      return void res.end();
    }
    if (path === '/moved-home') return html(page('Moved home', '<a href="/to-bare">Bare</a>'));
    if (path === '/to-bare') {
      res.writeHead(301, { location: `http://site.test:${port}/bare-page` });
      return void res.end();
    }
    if (path === '/university') {
      res.writeHead(301, { location: `http://help.other.test:${port}/en` });
      return void res.end();
    }
    if (path === '/old') {
      res.writeHead(301, { location: '/new' });
      return void res.end();
    }
    if (path === '/') {
      return html(
        page('Home', `<a href="/university">University</a> <a href="/old">Old</a>`)
      );
    }
    html(page(`Page ${path}`, '<a href="/">Home</a>'));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(() => {
  server.close();
  rmSync(home, { recursive: true, force: true });
});

afterEach(() => {
  vi.restoreAllMocks();
  requests = [];
});

const hosts = () => [`site.test:${port}`, `www.site.test:${port}`, `help.other.test:${port}`];
const scoredUrls = (result: { categoryResults: Array<{ results: Array<{ details?: Record<string, unknown> }> }> }) =>
  new Set(result.categoryResults.flatMap((c) => c.results.map((r) => r.details?.['pageUrl'])));

describe('a linked URL that redirects to another host', () => {
  it('is counted, not scored, and its page is not read for links', async () => {
    const www = `http://www.site.test:${port}`;
    const auditor = new Auditor({ measureCwv: false, network: { allowHosts: hosts() }, externalLinks: { enabled: false } });
    const result = await auditor.auditWithCrawl(`http://site.test:${port}/`, 10, 1);

    // The start URL's apex-to-www redirect still moved the crawl, and a
    // redirect on the host is the site's page, scored
    const scored = scoredUrls(result);
    expect(scored.has(`http://site.test:${port}/`)).toBe(true);
    expect(scored.has(`${www}/old`)).toBe(true);
    expect(scored.has(`${www}/university`)).toBe(false);

    expect(result.coverage).toMatchObject({ offHost: 1, offHostSample: [`${www}/university`], measured: 2, attempted: 2, failed: 0 });
    expect(result.coverage?.pages).not.toContain(`${www}/university`);
    expect(result.coverage?.finalUrls?.[`${www}/university`]).toBe(`http://help.other.test:${port}/en`);
    expect(result.crawledPages).toBe(2);
    expect(result.completionState).toBe('completed');

    // The help centre's links were never followed, on either host
    expect(requests.filter((r) => /\/en\/[ab]$|only-from-help/.test(r))).toEqual([]);
    expect(coverageLine(result)).toContain('Off-site redirects: 1 linked URL not scored');

    const saved = saveAuditToDatabase(result, { projectName: 'off-host', source: 'cli' });
    const detail = getAuditDetail(getAuditsDatabase(), saved.auditId);
    expect(detail?.result.coverage).toMatchObject({ offHost: 1, offHostSample: [`${www}/university`] });
  }, 30_000);

  it('keeps the redirect in the site graph as a 3xx, and out of the page count', async () => {
    const crawler = new Crawler({ maxPages: 10, concurrency: 1, respectRobots: false });
    const policy = { blockPrivate: true, allowHosts: new Set(hosts()) };
    const pages = await runWithNetPolicy(policy, () => crawler.crawl(`http://www.site.test:${port}/`));
    const off = pages.find((p) => p.url.endsWith('/university'))!;
    expect(off.offHost).toBe(true);
    expect(off.context.html).toBe('');
    const site = crawler.buildSiteContext();
    expect(site.pages!.get(off.url)).toMatchObject({ statusCode: 301, offHost: true });
    expect(site.pageCount).toBe(pages.filter((p) => !p.offHost && !p.error).length);
    expect(crawler.getReport()).toMatchObject({ offHost: 1 });
    expect(crawlWarnings(crawler.getReport(), pages.length).join('\n')).toContain('1 linked URL redirects to another host');
  }, 30_000);

  it('is the site\'s own page when it lands on the bare name of the crawled www. host', async () => {
    const www = `http://www.site.test:${port}`;
    const auditor = new Auditor({ measureCwv: false, network: { allowHosts: hosts() }, externalLinks: { enabled: false } });
    const result = await auditor.auditWithCrawl(`${www}/moved-home`, 10, 1);
    // As the start URL's move to www. and the site's request pool count them: one site
    expect(scoredUrls(result).has(`${www}/to-bare`)).toBe(true);
    expect(result.coverage?.offHost).toBeUndefined();
    expect(result.crawledPages).toBe(2);
    expect(result.coverage?.finalUrls?.[`${www}/to-bare`]).toBe(`http://site.test:${port}/bare-page`);
  }, 30_000);

  it('is counted in the MCP run summary', async () => {
    const mcp = createMcpServer({ allowPrivate: false, allowHosts: hosts() });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await mcp.connect(serverTransport);
    const client = new Client({ name: 'test', version: '1.0.0' });
    await client.connect(clientTransport);
    const call = (await client.callTool({
      name: 'audit_url',
      arguments: { url: `http://www.site.test:${port}/`, crawl: true, maxPages: 6, waitS: 25 },
    })) as { content: Array<{ text: string }> };
    const summary = JSON.parse(call.content[0].text)['summary'] as { coverage: Record<string, unknown> };
    expect(summary.coverage).toMatchObject({ offHost: 1, offHostSample: [`http://www.site.test:${port}/university`] });
  }, 30_000);
});
