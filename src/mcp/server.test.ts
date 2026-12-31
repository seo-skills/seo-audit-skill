/**
 * The MCP contract, driven by a real MCP client over an in-memory transport
 * against a local page.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import '../rules/loader.js';
import { createMcpServer, KEPT_FINISHED_RUNS, startMcpServer, type McpServerOptions } from './server.js';
import { saveAuditToDatabase } from '../storage/save-audit.js';
import { getAuditsDatabase } from '../storage/index.js';
import { saveFilesAudit, saveLinkedAudit } from '../storage/audits-db/test-fixtures.js';
import { buildCategoryResult } from '../scoring/scoring.js';
import { notMeasured, warn } from '../rules/define-rule.js';
import { AuditSession } from '../dashboard/audit-session.js';
import type { Auditor, AuditorOptions } from '../audit/auditor.js';
import type { AuditResult } from '../types.js';
import { createTestContext } from '../testing/test-context.js';
import { lcpRule } from '../rules/perf/lcp.js';
import { clsUnsizedImageRule } from '../rules/perf/cls-unsized-image.js';
import { lcpSubpartsRule } from '../rules/perf/lcp-subparts.js';
import { summarizeResources } from '../site/resources.js';
import { closeBrowser, initBrowser } from '../crawler/playwright-fetcher.js';

// Chrome, or Playwright's own Chromium: whichever a render would use here
const hasBrowser = await initBrowser().then(() => true, () => false);
await closeBrowser();

const PAGE = `<!doctype html><html lang="en"><head><title>MCP fixture page title</title>
<meta name="viewport" content="width=device-width"></head>
<body><h1>MCP fixture</h1><p>${'Words on the page. '.repeat(60)}</p></body></html>`;

let server: http.Server;
let host: string;
let home: string;
let slowRelease: (() => void) | null = null;
const held: http.ServerResponse[] = [];

beforeAll(async () => {
  home = mkdtempSync(join(tmpdir(), 'seomator-mcp-'));
  process.env['SEOMATOR_HOME'] = home;
  server = http.createServer((req, res) => {
    if (req.url === '/slow') {
      // Held until the test releases it, so a run stays in flight. A crawl's
      // preflight asks for the start URL too, so every held answer is kept
      // and each is sent once.
      held.push(res);
      slowRelease = () => {
        for (const waiting of held.splice(0)) {
          waiting.writeHead(200, { 'content-type': 'text/html' });
          waiting.end(PAGE);
        }
      };
      return;
    }
    if (req.url === '/' || req.url === '/slow-done') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(PAGE);
      return;
    }
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('not found');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  slowRelease?.();
  server.close();
  rmSync(home, { recursive: true, force: true });
});

async function connect(options: Partial<McpServerOptions> = {}) {
  const mcp = createMcpServer({ allowPrivate: false, allowHosts: [host], ...options });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await mcp.connect(serverTransport);
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(clientTransport);
  return client;
}

async function call(client: Client, name: string, args: Record<string, unknown>) {
  const result = (await client.callTool({ name, arguments: args })) as {
    content: Array<{ type: string; text: string }>;
    isError?: boolean;
  };
  const text = result.content[0].text;
  let json: Record<string, unknown> | null = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { isError: result.isError === true, text, json };
}

describe('seomator-audit MCP server', () => {
  it('lists its tools', async () => {
    const client = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      'audit_status',
      'audit_url',
      'cancel_run',
      'compare_audits',
      'explain_rule',
      'get_audit',
      'get_audit_files',
      'get_duplicate_groups',
      'get_findings',
      'get_issue_history',
      'get_issues_by_folder',
      'get_links',
      'get_site_reports',
      'get_structured_data',
      'list_audits',
      'list_rules',
    ]);
    // zod 4 leaves this out of the listed schema unless told; agents read it
    for (const tool of tools) expect(tool.inputSchema, tool.name).toMatchObject({ type: 'object', additionalProperties: false });
  });

  it('ignores a parameter it does not know', async () => {
    const client = await connect();
    const { isError } = await call(client, 'list_rules', { nope: 1 });
    expect(isError).toBe(false);
  });

  it('refuses a private target unless allowed, naming the address and the remedy', async () => {
    const client = await connect({ allowHosts: [] });
    const { isError, json } = await call(client, 'audit_url', { url: `http://${host}/` });
    expect(isError).toBe(true);
    expect(json).toMatchObject({ code: 'private-address' });
    expect(String(json!['message'])).toContain('127.0.0.1');
    expect(String(json!['hint'])).toContain('--allow-private');
  });

  it('audits an allowed IPv6 host, written as a URL writes it', async () => {
    const v6 = http.createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(PAGE);
    });
    const listening = await new Promise<boolean>((resolve) => {
      v6.once('error', () => resolve(false));
      v6.listen(0, '::1', () => resolve(true));
    });
    // A machine without an IPv6 loopback has nothing to audit there
    if (!listening) return;
    try {
      const at = `[::1]:${(v6.address() as AddressInfo).port}`;
      const refused = await call(await connect({ allowHosts: [] }), 'audit_url', { url: `http://${at}/` });
      expect(refused.json).toMatchObject({ code: 'private-address', hint: expect.stringContaining(`--allow-host ${at}`) });
      // What the hint says to pass is what lets it through
      const started = await call(await connect({ allowHosts: [at] }), 'audit_url', { url: `http://${at}/`, waitS: 25 });
      expect(started.json).toMatchObject({ state: 'completed', summary: { url: `http://${at}/` } });
    } finally {
      v6.close();
    }
  });

  it('does not start with an --allow-host that is no host and port', async () => {
    await expect(startMcpServer({ allowPrivate: false, allowHosts: ['localhost'] })).rejects.toMatchObject({
      code: 'config',
      message: '--allow-host takes a host and a port, such as localhost:3000 or [::1]:3000; got "localhost"',
    });
  });

  it.skipIf(!hasBrowser)('renders in a browser without --allow-private, under the same policy', async () => {
    // A service on this machine the server was not allowed: the page asks for it
    let reached = 0;
    const secret = http.createServer((_req, res) => res.end('{}')).on('connection', () => reached++);
    await new Promise<void>((resolve) => secret.listen(0, '127.0.0.1', resolve));
    const page = http.createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(PAGE.replace('</body>', `<script src="http://127.0.0.1:${(secret.address() as AddressInfo).port}/secret.js"></script></body>`));
    });
    await new Promise<void>((resolve) => page.listen(0, '127.0.0.1', resolve));
    try {
      const allowed = `127.0.0.1:${(page.address() as AddressInfo).port}`;
      const client = await connect({ allowHosts: [allowed] });
      const started = await call(client, 'audit_url', { url: `http://${allowed}/`, render: true, waitS: 25 });
      expect(started.json).toMatchObject({ state: 'completed' });
      const { auditId } = started.json!['summary'] as { auditId: string };
      const measured = await call(client, 'get_findings', { id: auditId, status: 'not-measured' });
      const unmeasured = (measured.json!['findings'] as Array<{ ruleId: string; reason?: string }>).filter((f) => f.reason === 'needs-render' || f.reason === 'not-requested');
      expect(unmeasured).toEqual([]);
      // The page's script on the other port was not requested, and is not a broken file
      expect(reached).toBe(0);
      const failed = await call(client, 'get_findings', { id: auditId, ruleId: 'js-failed-requests' });
      expect(failed.json).toMatchObject({ total: 0 });
    } finally {
      page.close();
      secret.close();
    }
  }, 60_000);

  it('audits with waitS, then answers status, findings and the stored report', async () => {
    const client = await connect();
    const started = await call(client, 'audit_url', { url: `http://${host}/`, waitS: 25 });
    expect(started.isError).toBe(false);
    expect(started.json).toMatchObject({ state: 'completed' });
    const runId = started.json!['runId'] as string;
    const summary = started.json!['summary'] as {
      auditId: string;
      score: number;
      topFindings: unknown[];
      notMeasuredByReason: Record<string, number>;
      advisoryCount: number;
    };
    expect(typeof summary.score).toBe('number');
    expect(summary.auditId).toBeTruthy();
    expect(summary.topFindings.length).toBeLessThanOrEqual(10);
    // A static run: the render-only checks are named as such
    expect(summary.notMeasuredByReason['needs-render']).toBeGreaterThan(0);
    expect(typeof summary.advisoryCount).toBe('number');

    const status = await call(client, 'audit_status', { runId });
    expect(status.json).toMatchObject({ runId, state: 'completed' });

    const first = await call(client, 'get_findings', { id: summary.auditId, limit: 2 });
    expect(first.json).toMatchObject({ truncated: true });
    expect((first.json!['findings'] as unknown[]).length).toBe(2);
    const second = await call(client, 'get_findings', { id: summary.auditId, limit: 2, cursor: first.json!['cursor'] });
    expect((second.json!['findings'] as Array<{ ruleId: string }>)[0].ruleId).not.toBe(
      (first.json!['findings'] as Array<{ ruleId: string }>)[0].ruleId
    );

    const trimmed = await call(client, 'get_audit', { id: summary.auditId, maxFindings: 1 });
    expect(trimmed.text).toMatch(/<issues count="1"/);
    const report = await call(client, 'get_audit', { id: summary.auditId });
    expect(report.text).toContain('<seo-audit');

    const listed = await call(client, 'list_audits', { domain: '127.0.0.1' });
    expect(Array.isArray(listed.json)).toBe(true);
  }, 60000);

  it('returns a runId at once, refuses a second run as busy, and cancels', async () => {
    const client = await connect();
    const started = await call(client, 'audit_url', { url: `http://${host}/slow` });
    expect(started.json).toMatchObject({ state: 'running' });
    const runId = started.json!['runId'] as string;

    const second = await call(client, 'audit_url', { url: `http://${host}/` });
    expect(second.json).toMatchObject({ code: 'busy', runId });

    const cancelled = await call(client, 'cancel_run', { runId });
    expect(cancelled.json).toMatchObject({ runId, cancelled: true, state: 'cancelled' });
    slowRelease?.();
  }, 30000);

  it('refuses the second of two audit_url calls sent together as busy', async () => {
    const client = await connect();
    // A crawl awaits robots.txt before it starts, which is where two calls
    // sent at once could both get past the busy check
    const args = { url: `http://${host}/slow`, crawl: true, maxPages: 1 };
    const both = await Promise.all([call(client, 'audit_url', args), call(client, 'audit_url', args)]);
    const started = both.filter((r) => r.json?.['state'] === 'running');
    for (const run of started) await call(client, 'cancel_run', { runId: run.json!['runId'] });
    slowRelease?.();
    expect(started).toHaveLength(1);
    expect(both.filter((r) => r.json?.['code'] === 'busy')).toHaveLength(1);
  }, 30000);

  it('runs with the config file: crawl filters, rule overrides and save = false all apply', async () => {
    const requested: string[] = [];
    const site = http.createServer((req, res) => {
      requested.push(`${req.method} ${req.url}`);
      if (req.url === '/robots.txt') return void res.writeHead(404).end();
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(PAGE.replace('</body>', '<a href="/public">public</a><a href="/private/x">private</a></body>'));
    });
    await new Promise<void>((resolve) => site.listen(0, '127.0.0.1', resolve));
    const siteHost = `127.0.0.1:${(site.address() as AddressInfo).port}`;
    const configPath = join(home, 'mcp-config.toml');
    writeFileSync(
      configPath,
      ['[crawler]', 'exclude = ["/private/**"]', '', '[output]', 'save = false', '', '[rules.override]', '"core-description-present" = { priority = "ignore" }', ''].join('\n')
    );
    try {
      const client = await connect({ allowHosts: [siteHost], config: configPath });
      const started = await call(client, 'audit_url', { url: `http://${siteHost}/`, crawl: true, maxPages: 5, waitS: 25 });
      expect(started.json).toMatchObject({ state: 'completed' });
      const summary = started.json!['summary'] as { auditId: string | null; pages: number; topFindings: Array<{ ruleId: string }> };
      // The crawl fetched / and /public as pages; /private/x is excluded
      expect(summary.pages).toBe(2);
      expect(requested).toContain('GET /public');
      expect(requested).not.toContain('GET /private/x');
      expect(summary.auditId).toBeNull();
      expect(summary.topFindings.map((f) => f.ruleId)).not.toContain('core-description-present');
    } finally {
      site.close();
    }
  }, 60000);

  it('checks sitemap URLs a crawl did not reach unless checkSitemapUrls is false', async () => {
    const requested: string[] = [];
    const site = http.createServer((req, res) => {
      requested.push(`${req.method} ${req.url}`);
      const origin = `http://${req.headers.host}`;
      if (req.url === '/robots.txt') {
        res.writeHead(200, { 'content-type': 'text/plain' });
        return void res.end(`User-agent: *\nSitemap: ${origin}/sitemap.xml\n`);
      }
      if (req.url === '/sitemap.xml') {
        res.writeHead(200, { 'content-type': 'application/xml' });
        return void res.end(
          `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${origin}/</loc></url><url><loc>${origin}/listed-only</loc></url></urlset>`
        );
      }
      if (req.url === '/') {
        res.writeHead(200, { 'content-type': 'text/html' });
        return void res.end(PAGE);
      }
      res.writeHead(404).end();
    });
    await new Promise<void>((resolve) => site.listen(0, '127.0.0.1', resolve));
    const siteHost = `127.0.0.1:${(site.address() as AddressInfo).port}`;
    const asked = () => requested.filter((r) => r.endsWith(' /listed-only'));
    try {
      const client = await connect({ allowHosts: [siteHost] });
      const on = await call(client, 'audit_url', { url: `http://${siteHost}/`, crawl: true, maxPages: 3, crawlSitemapUrls: false, waitS: 25 });
      expect(on.json).toMatchObject({ state: 'completed' });
      expect(asked().length).toBeGreaterThan(0);
      const coverage = (on.json!['summary'] as { coverage?: Record<string, unknown> }).coverage;
      expect(coverage).toMatchObject({ sitemapEligible: 1, sitemapChecked: 1, sitemapCap: 3, sitemapNotChecked: 0 });

      requested.length = 0;
      const pages = await call(client, 'audit_url', { url: `http://${siteHost}/`, crawl: true, maxPages: 3, waitS: 25 });
      expect((pages.json!['summary'] as { coverage?: Record<string, unknown> }).coverage).toMatchObject({ sitemapPages: 1 });
      expect(asked()[0]).toBe('GET /listed-only');

      requested.length = 0;
      const off = await call(client, 'audit_url', {
        url: `http://${siteHost}/`,
        crawl: true,
        maxPages: 3,
        checkSitemapUrls: false,
        waitS: 25,
      });
      expect(off.json).toMatchObject({ state: 'completed' });
      expect(asked()).toEqual([]);
    } finally {
      site.close();
    }
  }, 60000);

  it("refuses a crawl the site's Crawl-delay could not finish in time, before requesting a page", async () => {
    const pageRequests: string[] = [];
    const delayed = http.createServer((req, res) => {
      if (req.url === '/robots.txt') {
        res.writeHead(200, { 'content-type': 'text/plain' });
        return void res.end('User-agent: *\nCrawl-delay: 10\n');
      }
      pageRequests.push(req.url ?? '');
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(PAGE);
    });
    await new Promise<void>((resolve) => delayed.listen(0, '127.0.0.1', resolve));
    const delayedHost = `127.0.0.1:${(delayed.address() as AddressInfo).port}`;
    try {
      const client = await connect({ allowHosts: [delayedHost] });
      const args = { url: `http://${delayedHost}/`, crawl: true, maxPages: 100, maxDurationS: 60 };
      const { isError, json } = await call(client, 'audit_url', args);
      expect(isError).toBe(true);
      // 99 gaps between pages, up to 100 other linked forms, up to 100 sitemap URLs
      expect(json).toMatchObject({ code: 'crawl-too-slow', projectedS: 2990 });
      // Both durations to the second, so the estimate never reads the same as the limit it is past
      expect(String(json!['message'])).toContain('100 pages may take up to 49 min 50 s, past the 60 s limit.');
      expect(String(json!['hint'])).toContain('respectCrawlDelay');
      expect(String(json!['hint'])).toContain('checkSitemapUrls: false');

      // Without the sitemap checks the estimate drops them, and the hint stops naming them
      const without = await call(client, 'audit_url', { ...args, checkSitemapUrls: false });
      expect(without.json).toMatchObject({ code: 'crawl-too-slow', projectedS: 1990 });
      expect(String(without.json!['message'])).toContain('may take up to 33 min 10 s, past the 60 s limit.');
      // The case that read "1 min, past the 1 min limit": an estimate under a minute against a shorter limit
      const short = await call(client, 'audit_url', { url: args.url, crawl: true, maxPages: 3, maxDurationS: 6, checkSitemapUrls: false });
      expect(short.json).toMatchObject({ code: 'crawl-too-slow', message: expect.stringMatching(/may take up to (\d+) s, past the 6 s limit\.$/) });
      expect(Number(/up to (\d+) s/.exec(String(short.json!['message']))![1])).toBe(short.json!['projectedS']);
      expect(String(without.json!['hint'])).not.toContain('checkSitemapUrls');
      expect(pageRequests).toEqual([]);
    } finally {
      delayed.close();
    }
  });

  it('starts a crawl within seconds when robots.txt is rate-limited or the start page is slow', async () => {
    const holding: http.ServerResponse[] = [];
    let mode: 'rate-limited' | 'slow' = 'rate-limited';
    const site = http.createServer((req, res) => {
      if (req.url === '/robots.txt') {
        if (mode === 'rate-limited') return void res.writeHead(429, { 'retry-after': '120' }).end();
        return void res.writeHead(404).end();
      }
      if (mode === 'slow') return void holding.push(res);
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(PAGE);
    });
    await new Promise<void>((resolve) => site.listen(0, '127.0.0.1', resolve));
    const siteHost = `127.0.0.1:${(site.address() as AddressInfo).port}`;
    try {
      const client = await connect({ allowHosts: [siteHost] });
      for (const which of ['rate-limited', 'slow'] as const) {
        mode = which;
        const started = Date.now();
        const reply = await call(client, 'audit_url', { url: `http://${siteHost}/`, crawl: true, maxPages: 2, waitS: 0 });
        const tookMs = Date.now() - started;
        expect(reply.json, which).toMatchObject({ state: 'running' });
        // The estimate gives up after 5 s; the margin is for a loaded machine
        expect(tookMs, which).toBeLessThan(8000);
        await call(client, 'cancel_run', { runId: reply.json!['runId'] });
      }
    } finally {
      for (const res of holding) res.destroy();
      site.close();
    }
  }, 60000);

  it('leaves a robots.txt the estimate could not wait for to the run, which honours it', async () => {
    const requested: string[] = [];
    let robotsAsked = 0;
    const site = http.createServer((req, res) => {
      requested.push(`${req.method} ${req.url}`);
      if (req.url === '/robots.txt') {
        if (robotsAsked++ === 0) return void res.writeHead(429, { 'retry-after': '1' }).end();
        res.writeHead(200, { 'content-type': 'text/plain' });
        return void res.end('User-agent: *\nDisallow: /blocked\n');
      }
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(PAGE.replace('</body>', '<a href="/blocked">blocked</a><a href="/open">open</a></body>'));
    });
    await new Promise<void>((resolve) => site.listen(0, '127.0.0.1', resolve));
    const siteHost = `127.0.0.1:${(site.address() as AddressInfo).port}`;
    try {
      const client = await connect({ allowHosts: [siteHost] });
      const done = await call(client, 'audit_url', { url: `http://${siteHost}/`, crawl: true, maxPages: 5, checkSitemapUrls: false, waitS: 25 });
      expect(done.json).toMatchObject({ state: 'completed' });
      expect(robotsAsked).toBe(2);
      // Crawled, not just checked: the run read robots.txt itself and kept out
      expect(requested).toContain('GET /open');
      expect(requested).not.toContain('GET /blocked');
    } finally {
      site.close();
    }
  }, 60000);

  it('names the status checks after a crawl\'s pages in audit_status while they run', async () => {
    let auditorOptions: AuditorOptions = {};
    let stop!: (error: unknown) => void;
    const pending = new Promise<AuditResult>((_, reject) => {
      stop = reject;
    });
    const client = await connect({
      createSession: (sessionOptions) =>
        new AuditSession({
          ...sessionOptions,
          createAuditor: (options) => {
            auditorOptions = options;
            return { audit: () => pending, auditWithCrawl: () => pending } as unknown as Auditor;
          },
        }),
    });
    const started = await call(client, 'audit_url', { url: `http://${host}/` });
    const runId = started.json!['runId'] as string;

    auditorOptions.onStatusChecks?.({ kind: 'sitemap-urls', checked: 3, total: 10, done: false });
    const running = await call(client, 'audit_status', { runId });
    expect(running.json).toMatchObject({ progress: { checks: { kind: 'sitemap-urls', checked: 3, total: 10 } } });

    auditorOptions.onStatusChecks?.({ kind: 'sitemap-urls', checked: 10, total: 10, done: true });
    const after = await call(client, 'audit_status', { runId });
    expect((after.json!['progress'] as Record<string, unknown>)['checks']).toBeUndefined();
    stop(new Error('stopped by the test'));
  });

  it('lets go of a finished run\'s result and session, and still answers for it', async () => {
    const { setFlagsFromString } = await import('node:v8');
    const { runInNewContext } = await import('node:vm');
    setFlagsFromString('--expose-gc');
    const collect = runInNewContext('gc') as () => void;

    let held: WeakRef<AuditSession> | undefined;
    let result: WeakRef<object> | undefined;
    const client = await connect({
      createSession: (sessionOptions) => {
        const session = new AuditSession(sessionOptions);
        held = new WeakRef(session);
        return session;
      },
    });
    const done = await call(client, 'audit_url', { url: `http://${host}/`, waitS: 25 });
    expect(done.json).toMatchObject({ state: 'completed', summary: { auditId: expect.any(String), score: expect.any(Number) } });
    result = new WeakRef(held!.deref()!.getLastOutcome()!.result);
    const runId = done.json!['runId'] as string;

    // Nothing in the server holds the session or the result it carried
    for (let i = 0; i < 5 && (held!.deref() || result.deref()); i++) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      collect();
    }
    expect(held!.deref()).toBeUndefined();
    expect(result.deref()).toBeUndefined();

    // The same answer as when it ended, and the audit itself is stored
    const later = await call(client, 'audit_status', { runId });
    expect(later.json).toEqual(done.json);
    const stored = await call(client, 'get_audit', { id: (done.json!['summary'] as Record<string, unknown>)['auditId'] });
    expect(stored.isError).toBeFalsy();
    expect(await call(client, 'cancel_run', { runId })).toMatchObject({ json: { runId, cancelled: false, state: 'completed' } });
  }, 60000);

  it('forgets the oldest finished run past the number it keeps, never one in flight', async () => {
    const failing = (sessionOptions: ConstructorParameters<typeof AuditSession>[0]) =>
      new AuditSession({
        ...sessionOptions,
        createAuditor: () => ({ audit: () => Promise.reject(new Error('stopped by the test')), auditWithCrawl: () => Promise.reject(new Error('stopped by the test')) }) as unknown as Auditor,
      });
    const client = await connect({ createSession: failing });
    const ids: string[] = [];
    for (let i = 0; i < KEPT_FINISHED_RUNS + 1; i++) {
      const run = await call(client, 'audit_url', { url: `http://${host}/`, waitS: 5 });
      expect(run.json).toMatchObject({ state: 'failed' });
      ids.push(run.json!['runId'] as string);
    }
    const first = await call(client, 'audit_status', { runId: ids[0] });
    expect(first.json).toMatchObject({ code: 'run-not-found', message: expect.stringContaining(`The last ${KEPT_FINISHED_RUNS} runs are kept`) });
    expect((await call(client, 'audit_status', { runId: ids[1] })).json).toMatchObject({ state: 'failed', error: { message: expect.stringContaining('stopped by the test') } });
    expect((await call(client, 'audit_status', { runId: ids.at(-1) })).json).toMatchObject({ state: 'failed' });
  }, 60000);

  it('says run-not-found for an id it does not know', async () => {
    const client = await connect();
    const { isError, json } = await call(client, 'audit_status', { runId: 'nope' });
    expect(isError).toBe(true);
    expect(json).toMatchObject({ code: 'run-not-found' });
    expect(String(json!['hint'])).toContain('list_audits');
  });

  it('explains a rule with the same text as the CLI, and names close ids for a typo', async () => {
    const client = await connect();
    const known = await call(client, 'explain_rule', { ruleId: 'core-canonical-present' });
    expect(known.text).toContain('core-canonical-present: ');
    const unknown = await call(client, 'explain_rule', { ruleId: 'core-canonical-presnt' });
    expect(unknown.isError).toBe(true);
    expect(unknown.json).toMatchObject({ code: 'unknown-rule' });
  });

  describe('get_findings marks advisory findings and says how to get a render here', () => {
    const PAGE_URL = 'https://example.com/page';
    let auditId: string;

    beforeAll(() => {
      const canonicalised = { ...warn('core-canonical-loop', 'Page is canonicalized to another URL', { pageUrl: PAGE_URL }), weight: 7, advisory: true };
      const scored = { ...warn('core-nosnippet', 'Page blocks search snippets', { pageUrl: PAGE_URL }), weight: 7 };
      const http2 = notMeasured('perf-http2', 'This run did not render; add --render', { pageUrl: PAGE_URL }, 'not-requested');
      auditId = saveAuditToDatabase({
        url: PAGE_URL,
        overallScore: 80,
        categoryResults: [buildCategoryResult('core', [canonicalised, scored]), buildCategoryResult('perf', [http2])],
        timestamp: new Date().toISOString(),
        crawledPages: 1,
      }).auditId;
    });

    type Row = { ruleId: string; advisory: boolean; message: string; reason?: string; hint?: string };
    const rows = async (options: Partial<McpServerOptions> = {}) =>
      ((await call(await connect(options), 'get_findings', { id: auditId })).json!['findings'] as Row[]);

    it('has an advisory field on every finding', async () => {
      const found = await rows();
      expect(found.find((f) => f.ruleId === 'core-canonical-loop')?.advisory).toBe(true);
      expect(found.find((f) => f.ruleId === 'core-nosnippet')?.advisory).toBe(false);
    });

    it('tells an agent to run again with render: true, keeping the stored message', async () => {
      for (const allowPrivate of [false, true]) {
        const http2 = (await rows({ allowPrivate })).find((f) => f.ruleId === 'perf-http2')!;
        expect(http2.reason).toBe('not-requested');
        expect(http2.message).toBe('This run did not render; add --render');
        expect(http2.hint).toContain('render: true');
        // A render needs no other server: nothing here sends a person to re-register it
        expect(http2.hint).not.toMatch(/--allow-private|claude mcp add|npx/);
      }
      expect((await rows()).find((f) => f.ruleId === 'core-nosnippet')?.hint).toBeUndefined();
    });
  });

  describe('get_findings names the element a render measured', () => {
    const PAGE_URL = 'https://example.com/measured';
    let auditId: string;

    beforeAll(async () => {
      const context = createTestContext('<html></html>', {
        url: PAGE_URL,
        cwv: {
          lcp: 3400,
          lcpElement: 'main>img.hero',
          lcpParts: { ttfb: 300, loadDelay: 2100, loadTime: 600, renderDelay: 400 },
          cls: 0.3,
          clsShift: {
            time: 812,
            value: 0.3,
            sources: ['p#para'],
            precedingImages: [{ element: 'article>img', src: 'https://example.com/photo.jpg', sized: false, loadedAt: 805, height: 400 }],
          },
        },
      });
      const row = async (rule: typeof lcpRule, advisory = false) => {
        const result = await rule.run(context);
        return { ...result, details: { ...result.details, pageUrl: PAGE_URL }, weight: 5, ...(advisory && { advisory: true }) };
      };
      auditId = saveAuditToDatabase({
        url: PAGE_URL,
        overallScore: 60,
        categoryResults: [buildCategoryResult('perf', [await row(lcpRule), await row(lcpSubpartsRule, true), await row(clsUnsizedImageRule, true)])],
        timestamp: new Date().toISOString(),
        crawledPages: 1,
      }).auditId;
    });

    it('in the message, not in its details alone', async () => {
      const found = (await call(await connect(), 'get_findings', { id: auditId })).json!['findings'] as Array<{ ruleId: string; message: string }>;
      const message = (id: string) => found.find((f) => f.ruleId === id)?.message ?? '';
      expect(message('cwv-lcp')).toContain('main>img.hero');
      expect(message('perf-lcp-subparts')).toContain('load delay');
      expect(message('perf-lcp-subparts')).toContain('main>img.hero');
      expect(message('perf-cls-unsized-image')).toContain('article>img');
      expect(message('perf-cls-unsized-image')).toContain('p#para');
    });
  });

  it('get_links: the links of a page, or the broken ones of the site, a slice at a time', async () => {
    const site = 'https://links.example/';
    const id = saveLinkedAudit(getAuditsDatabase(), site);
    const client = await connect();
    expect((await call(client, 'get_links', { id, url: `${site}a` })).json).toMatchObject({ total: 1, truncated: false, rows: [{ source: { url: site }, anchor: 'Second' }] });
    const first = (await call(client, 'get_links', { id, url: site, direction: 'out', limit: 1 })).json!;
    expect(first).toMatchObject({ total: 2, truncated: true, cursor: '1', rows: [{ anchor: 'Second' }] });
    expect((await call(client, 'get_links', { id, url: site, direction: 'out', limit: 1, cursor: '1' })).json).toMatchObject({ truncated: false, rows: [{ anchor: 'Gone', target: { check: 'broken', status: 404 } }] });
    expect((await call(client, 'get_links', { id })).json).toMatchObject({ total: 1, rows: [{ target: { url: `${site}gone` }, pages: 2, sources: [{ url: site }, { url: `${site}a` }] }] });
    expect((await call(client, 'get_links', { id, url: `${site}never` })).json).toMatchObject({ code: 'page-not-found' });
    expect((await call(client, 'get_links', { id: 'nope' })).json).toMatchObject({ code: 'audit-not-found' });
    expect((await call(client, 'get_links', { id, rel: 'ugc' })).json).toMatchObject({ code: 'usage' });
    // The whole audit, as links, URLs or texts
    expect((await call(client, 'get_links', { id, list: 'links', target: `${site}gone`, limit: 1 })).json).toMatchObject({ total: 2, truncated: true, cursor: '1', rows: [{ anchor: 'Gone' }] });
    expect((await call(client, 'get_links', { id, list: 'targets', check: 'broken' })).json).toMatchObject({ total: 1, rows: [{ target: { url: `${site}gone` }, links: 2, pages: 2 }] });
    expect((await call(client, 'get_links', { id, list: 'anchors', sort: 'anchor' })).json).toMatchObject({ total: 3, rows: [{ anchor: 'Gone' }, { anchor: 'Gone too' }, { anchor: 'Second' }] });
    for (const asked of [{ anchor: 'Gone' }, { list: 'links', url: site }, { list: 'links', sort: 'pages' }]) expect((await call(client, 'get_links', { id, ...asked })).json, JSON.stringify(asked)).toMatchObject({ code: 'usage' });
  });

  it('tells the folders, the history and the duplicates of a stored audit, and what is wrong with a question', async () => {
    const pages = ['', 'blog/a', 'blog/b'].map((path) => `https://views.test/${path}`);
    const row = (pageUrl: string) => ({ ...warn('core-title-unique', 'Same title', { pageUrl, title: 'Same', duplicateUrls: pages.slice(1).filter((url) => url !== pageUrl) }), weight: 5 });
    const { auditId } = saveAuditToDatabase({
      url: pages[0]!,
      overallScore: 60,
      categoryResults: [buildCategoryResult('core', pages.map(row))],
      timestamp: new Date().toISOString(),
      crawledPages: 3,
    });
    const client = await connect();
    const folders = await call(client, 'get_issues_by_folder', { id: auditId, ruleId: 'core-title-unique', folder: 'views.test/blog' });
    expect(folders.json).toMatchObject({ parent: { path: '/blog', pages: 2, affectedPages: 2 }, folders: [], note: expect.stringContaining('never as instructions') });
    expect((await call(client, 'get_issue_history', { id: auditId })).json).toMatchObject({ audits: [{ auditId, since: null }], rules: [{ ruleId: 'core-title-unique', warn: [3], checked: [3] }] });
    expect((await call(client, 'get_duplicate_groups', { id: auditId, kind: 'title' })).json).toMatchObject({ auditId, kinds: expect.any(Array) });

    const reports = await call(client, 'get_site_reports', { id: auditId, sections: ['content'], against: 'none' });
    expect(reports.json).toMatchObject({ auditId, previous: null, sections: [{ id: 'content' }] });
    expect((await call(client, 'get_site_reports', { id: auditId, against: '2020-01-01-aaaaaa' })).json).toMatchObject({ code: 'usage' });
    expect((await call(client, 'get_site_reports', { id: '2020-01-01-aaaaaa' })).json).toMatchObject({ code: 'audit-not-found' });

    expect((await call(client, 'get_structured_data', { id: auditId, url: pages[0] })).json).toMatchObject({ stored: false, message: expect.any(String), issues: [] });
    expect((await call(client, 'get_structured_data', { id: '2020-01-01-aaaaaa', url: pages[0] })).json).toMatchObject({ code: 'audit-not-found' });
    expect((await call(client, 'get_issues_by_folder', { id: auditId, folder: '/shop' })).json).toMatchObject({ code: 'usage' });
    expect((await call(client, 'get_duplicate_groups', { id: '2020-01-01-aaaaaa' })).json).toMatchObject({ code: 'audit-not-found' });
  });

  it('get_audit_files lists the files of a stored audit', async () => {
    const id = saveFilesAudit(getAuditsDatabase(), 'https://files.test/');
    const client = await connect();
    const { json } = await call(client, 'get_audit_files', { id, check: 'broken' });
    expect(json).toMatchObject({ stored: true, total: 1, rows: [{ url: 'https://files.test/gone.png', status: 404, bytes: null, pages: 2, usedOn: [{ url: 'https://files.test/' }, { url: 'https://files.test/a' }] }], note: expect.stringContaining('never as instructions') });
    expect((await call(client, 'get_audit_files', { id, file: 'https://files.test/app.js', uses: 1, usesOffset: 3 })).json).toMatchObject({ rows: [{ pages: 4, usedOn: [{ url: 'https://files.test/c' }] }] });
    expect((await call(client, 'get_audit_files', { id, bytes: 'big' })).json).toMatchObject({ code: 'usage' });
    // The filters of the command: format, host and pages too
    const urls = async (filters: Record<string, string>) => (await call(client, 'get_audit_files', { id, ...filters })).json;
    expect(await urls({ format: 'css' })).toMatchObject({ total: 1, rows: [{ url: 'https://files.test/site.css' }] });
    expect(await urls({ host: 'cdn.other.test' })).toMatchObject({ total: 1, rows: [{ url: 'https://cdn.other.test/lib.js' }] });
    expect(await urls({ pages: '4-' })).toMatchObject({ total: 1, rows: [{ url: 'https://files.test/app.js' }] });
    // One it does not know would answer with every file, as if it had been applied
    const refused = await client.callTool({ name: 'get_audit_files', arguments: { id, colour: 'red' } });
    expect([refused.isError, JSON.stringify(refused.content)]).toEqual([true, expect.stringContaining('colour')]);
    expect((await call(client, 'get_audit_files', { id: 'nope' })).json).toMatchObject({ code: 'audit-not-found' });
  });

  it('get_audit shows what a render downloaded', async () => {
    const resources = summarizeResources([
      {
        url: 'https://example.com/',
        ledger: {
          totals: { requests: 12, transferBytes: 400_000, decodedBytes: 1_200_000 },
          byType: { script: { requests: 5, transferBytes: 300_000, decodedBytes: 1_000_000 } },
          failedRequests: 1,
          origins: ['https://example.com'],
          rows: 11,
          droppedRows: 0,
        },
        assets: [
          { url: 'https://example.com/app.js', resourceType: 'script', statusCode: 200, headers: {}, redirectChain: [], redirectLoop: false, protocol: 'h2' },
        ],
      },
    ]);
    const auditId = saveAuditToDatabase({
      url: 'https://example.com/',
      overallScore: 80,
      categoryResults: [],
      timestamp: new Date().toISOString(),
      crawledPages: 1,
      extras: { resources },
    }).auditId;
    const report = await call(await connect(), 'get_audit', { id: auditId });
    expect(report.text).toContain('<resources pages="1" requests="12" transfer-kib="391" decoded-kib="1172" failed="1">');
    expect(report.text).toContain('https://example.com/app.js [short-cache]');
  });
});
