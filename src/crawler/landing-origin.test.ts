/**
 * A start URL that redirects to the `www.` form of its name moves the crawl
 * there: its links, its robots.txt and its Crawl-delay. The two hosts serve
 * opposite robots rules and delays, so a crawl that read the wrong file shows.
 * Any other entry redirect keeps the crawl where it started, with a warning.
 *
 * The fixture hosts resolve to loopback through the mocked resolvers, so no
 * real DNS lookup is made.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

vi.mock('node:dns', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:dns')>();
  const fake = new Set(['apex.test', 'www.apex.test', 'elsewhere.test']);
  const lookup = (host: string, options: unknown, callback?: unknown) => {
    const cb = (typeof options === 'function' ? options : callback) as (...args: unknown[]) => void;
    const opts = (typeof options === 'object' && options) || {};
    if (!fake.has(host)) return (real.lookup as (...args: unknown[]) => void)(host, opts, cb);
    process.nextTick(() =>
      (opts as { all?: boolean }).all ? cb(null, [{ address: '127.0.0.1', family: 4 }]) : cb(null, '127.0.0.1', 4)
    );
  };
  return { ...real, default: { ...real, lookup }, lookup };
});
vi.mock('node:dns/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:dns/promises')>();
  const fake = new Set(['apex.test', 'www.apex.test', 'elsewhere.test']);
  const lookup = (async (host: string, options?: { all?: boolean }) => {
    if (!fake.has(host)) return real.lookup(host, options as never);
    return options?.all ? [{ address: '127.0.0.1', family: 4 }] : { address: '127.0.0.1', family: 4 };
  }) as typeof real.lookup;
  return { ...real, default: { ...real, lookup }, lookup };
});

const { runAudit } = await import('../commands/audit.js');
const { createMcpServer } = await import('../mcp/server.js');
const { crawlLanding, adoptsLanding } = await import('./crawler.js');
const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
await import('../rules/loader.js');

let server: http.Server;
let port: number;
let home: string;
/** `host path` for every request the fixture answered */
let requests: string[] = [];

const page = (body: string, canonical?: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Landing fixture page</title>` +
  (canonical ? `<link rel="canonical" href="${canonical}">` : '') +
  `</head><body><h1>Landing</h1><p>${'Words on the page. '.repeat(40)}</p>${body}</body></html>`;

beforeAll(async () => {
  home = mkdtempSync(join(tmpdir(), 'seomator-landing-'));
  process.env['SEOMATOR_HOME'] = home;
  server = http.createServer((req, res) => {
    const host = (req.headers.host ?? '').replace(/:\d+$/, '');
    const path = req.url ?? '/';
    requests.push(`${host} ${path}`);
    const text = (body: string) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end(body);
    };
    if (host === 'apex.test') {
      // The apex blocks /b and asks for no delay; it sends every page to www
      if (path === '/robots.txt') return text('User-agent: *\nDisallow: /b\n');
      res.writeHead(301, { location: `http://www.apex.test:${port}${path}` });
      return void res.end();
    }
    if (host === 'elsewhere.test') {
      if (path === '/robots.txt') return void res.writeHead(404).end();
      res.writeHead(301, { location: `http://www.apex.test:${port}/` });
      return void res.end();
    }
    // www blocks /a and asks for a second between requests
    if (path === '/robots.txt') return text('User-agent: *\nDisallow: /a\nCrawl-delay: 1\n');
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    if (path === '/') {
      return void res.end(page('<a href="/a">a</a> <a href="/b">b</a> <a href="/c">c</a>', `http://www.apex.test:${port}/`));
    }
    res.end(page('<a href="/">home</a>'));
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
  process.exitCode = undefined;
  requests = [];
});

const config = (lines: string[]) => {
  const path = join(home, `seomator-${Math.random().toString(36).slice(2)}.toml`);
  writeFileSync(
    path,
    ['[crawler]', 'max_pages = 4', 'concurrency = 1', 'delay_ms = 0', 'per_host_delay_ms = 0', '', '[external_links]', 'enabled = false', '', '[output]', 'save = false', ...lines, ''].join('\n')
  );
  return path;
};

const robotsReads = (host: string) => requests.filter((r) => r === `${host} /robots.txt`).length;

describe('which origin a start URL lands on', () => {
  it('moves only between a name and its www. form, and from http to https', () => {
    expect(adoptsLanding('https://example.com/', 'https://www.example.com/')).toBe(true);
    expect(adoptsLanding('https://www.example.com/', 'https://example.com/')).toBe(true);
    expect(adoptsLanding('http://example.com/', 'https://www.example.com/')).toBe(true);
    expect(adoptsLanding('https://example.com/', 'http://example.com/')).toBe(false);
    expect(adoptsLanding('https://a.github.io/', 'https://b.github.io/')).toBe(false);
    expect(adoptsLanding('https://example.com/', 'https://shop.example.com/')).toBe(false);
    expect(adoptsLanding('http://example.com:8080/', 'https://example.com/')).toBe(false);
    // A fully qualified name ends in a dot and names the same host
    expect(adoptsLanding('https://example.com./', 'https://example.com/')).toBe(true);
    expect(adoptsLanding('http://example.com/', 'https://www.example.com./')).toBe(true);
  });

  it('says where to look when it stays put', () => {
    const landing = crawlLanding('https://a.github.io/', 'https://b.github.io/start');
    expect(landing).toMatchObject({ origin: 'https://a.github.io', adopted: false });
    expect(landing.warning).toBe(
      'start URL redirected to https://b.github.io/start; the crawl stays on https://a.github.io; audit https://b.github.io/start instead'
    );
    expect(crawlLanding('https://example.com/', 'https://www.example.com/').warning).toBeUndefined();
  });
});

describe('audit --crawl of an apex that redirects to www.', () => {
  it("crawls www.'s links under www.'s robots.txt and Crawl-delay, and reads the apex file never", async () => {
    const stdout: string[] = [];
    const stderr: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...args) => void stdout.push(args.join(' ')));
    vi.spyOn(console, 'error').mockImplementation((...args) => void stderr.push(args.join(' ')));
    await runAudit(`http://apex.test:${port}/`, {
      json: false,
      crawl: true,
      maxPages: 4,
      concurrency: 1,
      timeout: 5000,
      verbose: false,
      refresh: false,
      resume: false,
      save: false,
      format: 'json',
      config: config([]),
    });
    vi.restoreAllMocks();
    const result = JSON.parse(stdout.join('\n'));
    const www = `http://www.apex.test:${port}`;

    // www. disallows /a: it is counted, not crawled. The apex's Disallow: /b
    // would have kept /b out, and it was crawled
    expect(result.coverage.pages).not.toContain(`${www}/a`);
    expect(result.coverage.pages).toContain(`${www}/b`);
    expect(result.coverage.robotsBlocked).toBe(1);
    expect(result.coverage.robotsBlockedSample).toEqual([`${www}/a`]);
    expect(result.coverage.finalUrls[`http://apex.test:${port}/`]).toBe(`${www}/`);
    expect(robotsReads('www.apex.test')).toBe(1);
    expect(robotsReads('apex.test')).toBe(0);
    // The delay is www.'s, and the start page's self-canonical names www.
    expect(stderr.join('\n')).toContain('www.apex.test');
    const canonical = result.categoryResults
      .flatMap((c: { results: Array<{ ruleId: string; status: string; details?: { pageUrl?: string } }> }) => c.results)
      .find((r: { ruleId: string; details?: { pageUrl?: string } }) => r.ruleId === 'core-canonical-loop' && r.details?.pageUrl === `http://apex.test:${port}/`);
    expect(canonical?.status).toBe('pass');
    expect(process.exitCode ?? 0).toBe(0);
  }, 30000);

  it('knows the start page by the URL that served it in the checks between pages', async () => {
    const stdout: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...args) => void stdout.push(args.join(' ')));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await runAudit(`http://apex.test:${port}/`, {
      json: false,
      crawl: true,
      maxPages: 4,
      concurrency: 1,
      timeout: 5000,
      verbose: false,
      refresh: false,
      resume: false,
      save: false,
      format: 'json',
      config: config([]),
    });
    vi.restoreAllMocks();
    const result = JSON.parse(stdout.join('\n'));
    const start = `http://apex.test:${port}/`;
    const www = `http://www.apex.test:${port}`;
    type Verdict = { ruleId: string; status: string; message: string; details?: { pageUrl?: string } };
    const verdict = (ruleId: string, pageUrl: string): Verdict =>
      result.categoryResults
        .flatMap((c: { results: Verdict[] }) => c.results)
        .find((r: Verdict) => r.ruleId === ruleId && r.details?.pageUrl === pageUrl);

    // The start page's canonical names www./, the URL that served it: the
    // page itself. So the only link to /b, on the start page, counts
    expect(verdict('links-inbound-low-quality', `${www}/b`)).toMatchObject({ status: 'pass' });
    // /b and /c link to www./, and those are links to the start page
    expect(verdict('links-inbound-anchor-text', start).message).not.toContain('No inbound internal links');
    // and the start page is compared with /b and /c, whose title it shares
    expect(verdict('core-title-unique', start).status).not.toBe('not-measured');
    expect(verdict('core-title-unique', `${www}/b`).message).toContain('3 pages');
  }, 30000);

  it('keeps the crawl on the start host for any other redirect, and says so on stderr and in the JSON', async () => {
    const stdout: string[] = [];
    const stderr: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...args) => void stdout.push(args.join(' ')));
    vi.spyOn(console, 'error').mockImplementation((...args) => void stderr.push(args.join(' ')));
    await runAudit(`http://elsewhere.test:${port}/`, {
      json: false,
      crawl: true,
      maxPages: 4,
      concurrency: 1,
      timeout: 5000,
      verbose: false,
      refresh: false,
      resume: false,
      save: false,
      format: 'json',
      config: config([]),
    });
    vi.restoreAllMocks();
    const result = JSON.parse(stdout.join('\n'));
    const warning = `start URL redirected to http://www.apex.test:${port}/; the crawl stays on http://elsewhere.test:${port}; audit http://www.apex.test:${port}/ instead`;
    expect(stderr.join('\n')).toContain(warning);
    expect(result.warnings).toContain(warning);
    // www.'s links are another site's here
    expect(result.crawledPages).toBe(1);
    expect(requests).not.toContain('www.apex.test /b');
  }, 30000);
});

describe('MCP audit_url of an apex that redirects to www.', () => {
  async function connect(configPath: string) {
    const mcp = createMcpServer({
      allowPrivate: false,
      allowHosts: [`apex.test:${port}`, `www.apex.test:${port}`, `elsewhere.test:${port}`],
      config: configPath,
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await mcp.connect(serverTransport);
    const client = new Client({ name: 'test', version: '1.0.0' });
    await client.connect(clientTransport);
    return async (args: Record<string, unknown>) => {
      const result = (await client.callTool({ name: 'audit_url', arguments: args })) as { content: Array<{ text: string }>; isError?: boolean };
      return { isError: result.isError === true, json: JSON.parse(result.content[0].text) as Record<string, unknown> };
    };
  }

  it("estimates the crawl with www.'s Crawl-delay, not the apex's", async () => {
    const audit = await connect(config([]));
    const { isError, json } = await audit({ url: `http://apex.test:${port}/`, crawl: true, maxPages: 100, maxDurationS: 60 });
    expect(isError).toBe(true);
    expect(json).toMatchObject({ code: 'crawl-too-slow' });
    expect(String(json['message'])).toContain('www.apex.test');
    // Only the start URL's hops were asked where they lead; nothing was crawled
    expect(requests.filter((r) => !r.endsWith('/robots.txt'))).toEqual(['apex.test /', 'www.apex.test /']);
  }, 30000);

  it("crawls under www.'s robots.txt, read once for the estimate and the run", async () => {
    const audit = await connect(config([]));
    const { json } = await audit({ url: `http://apex.test:${port}/`, crawl: true, maxPages: 3, waitS: 25 });
    expect(json).toMatchObject({ state: 'completed' });
    const coverage = (json['summary'] as { coverage: Record<string, unknown> }).coverage;
    expect(coverage).toMatchObject({ robotsBlocked: 1, robotsBlockedSample: [`http://www.apex.test:${port}/a`] });
    expect(robotsReads('www.apex.test')).toBe(1);
  }, 30000);

  it('warns when the start URL redirects to another site', async () => {
    const audit = await connect(config([]));
    const { json } = await audit({ url: `http://elsewhere.test:${port}/`, crawl: true, maxPages: 2, waitS: 25 });
    expect(json['warnings']).toContain(
      `start URL redirected to http://www.apex.test:${port}/; the crawl stays on http://elsewhere.test:${port}; audit http://www.apex.test:${port}/ instead`
    );
  }, 30000);
});
