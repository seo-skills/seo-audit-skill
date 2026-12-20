/**
 * A crawl near the heap limit stops starting pages and scores what it has,
 * instead of dying with nothing to show. The limit is lowered (or the heap
 * reading faked) so a small local site trips it.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import v8 from 'node:v8';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Crawler, HEAP_STOP_RATIO } from './crawler.js';
import { Auditor } from '../auditor.js';
import { crawlWarnings as auditWarnings, MEMORY_STOP_NOTICE } from '../commands/audit.js';
import { crawlWarnings } from '../commands/crawl.js';
import { saveAuditToDatabase } from '../storage/save-audit.js';
import { getAuditDetail } from '../dashboard/queries.js';
import { getAuditsDatabase } from '../storage/index.js';
import { createMcpServer } from '../mcp/server.js';
import '../rules/loader.js';

let server: http.Server;
let base: string;
let home: string;

beforeAll(async () => {
  home = mkdtempSync(join(tmpdir(), 'seomator-heap-'));
  process.env['SEOMATOR_HOME'] = home;
  // A start page linking 12 pages, each a leaf
  server = http.createServer((req, res) => {
    if (req.url === '/robots.txt') return void res.writeHead(404).end();
    const links = Array.from({ length: 12 }, (_, i) => `<a href="/p${i}">Page ${i}</a>`).join(' ');
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(
      `<!doctype html><html lang="en"><head><title>Heap guard page ${req.url}</title></head>` +
        `<body><h1>Heap guard</h1><p>${'Some words. '.repeat(40)}</p>${req.url === '/' ? links : '<a href="/">Home</a>'}</body></html>`
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.close();
  rmSync(home, { recursive: true, force: true });
});

afterEach(() => vi.restoreAllMocks());

/** Make every heap reading say the heap is 90% full */
function fakeFullHeap(): void {
  const real = v8.getHeapStatistics();
  vi.spyOn(v8, 'getHeapStatistics').mockReturnValue({ ...real, used_heap_size: Math.ceil(real.heap_size_limit * 0.9) });
}

describe('the heap guard', () => {
  it('defaults to 85% of the heap limit', () => {
    expect(HEAP_STOP_RATIO).toBe(0.85);
  });

  it('stops starting pages past a lowered limit, after the start page, and counts what was left', async () => {
    const crawler = new Crawler({ maxPages: 13, concurrency: 2, respectRobots: false, heapStopRatio: 1e-9 });
    const pages = await crawler.crawl(`${base}/`);
    const report = crawler.getReport();
    expect(pages.map((page) => page.url)).toEqual([`${base}/`]);
    expect(report.stoppedByMemory).toBe(true);
    expect(report.stoppedByDeadline).toBe(false);
    expect(report.notFetched).toHaveLength(12);
    expect(crawlWarnings(report, pages.length).join('\n')).toMatch(/memory limit after 1 page; 12 pages still queued/);
  }, 20_000);

  it('stops every worker on one reading over the line, though the next readings are under it', async () => {
    // A collection between two readings: one over the line, then the rest under
    const real = v8.getHeapStatistics();
    let readings = 0;
    vi.spyOn(v8, 'getHeapStatistics').mockImplementation(() => ({
      ...real,
      used_heap_size: Math.ceil(real.heap_size_limit * (++readings === 1 ? 0.9 : 0.1)),
    }));
    const crawler = new Crawler({ maxPages: 13, concurrency: 4, respectRobots: false });
    const pages = await crawler.crawl(`${base}/`);
    const report = crawler.getReport();
    expect(readings).toBeGreaterThan(0);
    expect(pages.map((page) => page.url)).toEqual([`${base}/`]);
    expect(report.stoppedByMemory).toBe(true);
    expect(report.notFetched).toHaveLength(12);
  }, 20_000);

  it('does not stop a crawl below the limit, or when turned off', async () => {
    for (const heapStopRatio of [undefined, 1]) {
      const crawler = new Crawler({ maxPages: 13, concurrency: 2, respectRobots: false, ...(heapStopRatio && { heapStopRatio }) });
      const pages = await crawler.crawl(`${base}/`);
      expect(pages).toHaveLength(13);
      expect(crawler.getReport().stoppedByMemory).toBe(false);
    }
  }, 20_000);

  it('scores what was fetched and says why, in the JSON, the notice, the stored audit and MCP', async () => {
    fakeFullHeap();
    const auditor = new Auditor({ measureCwv: false, network: { allowHosts: [new URL(base).host] }, externalLinks: { enabled: false } });
    const result = await auditor.auditWithCrawl(`${base}/`, 13, 2);

    expect(result.crawledPages).toBe(1);
    expect(result.overallScore).toBeGreaterThan(0);
    expect(result.completionState).toBe('completed-with-gaps');
    expect(result.coverage).toMatchObject({ attempted: 13, measured: 1, notFetched: 12 });
    expect(result.extras?.['crawl']).toMatchObject({ stoppedByMemory: true, stoppedByDeadline: false });
    expect(auditWarnings(result, 0)).toContain(MEMORY_STOP_NOTICE);

    const saved = saveAuditToDatabase(result, { projectName: 'heap', source: 'cli' });
    const detail = getAuditDetail(getAuditsDatabase(), saved.auditId);
    expect(detail?.result.extras?.['crawl']).toMatchObject({ stoppedByMemory: true });
    expect(detail?.result.completionState).toBe('completed-with-gaps');

    const mcp = createMcpServer({ allowPrivate: false, allowHosts: [new URL(base).host] });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await mcp.connect(serverTransport);
    const client = new Client({ name: 'test', version: '1.0.0' });
    await client.connect(clientTransport);
    const call = (await client.callTool({ name: 'audit_url', arguments: { url: `${base}/`, crawl: true, maxPages: 5, waitS: 25 } })) as {
      content: Array<{ text: string }>;
    };
    const summary = JSON.parse(call.content[0].text)['summary'] as { coverage: Record<string, unknown> };
    expect(summary.coverage).toMatchObject({ measured: 1, stoppedByMemory: true });
    expect(summary.coverage['stoppedByDeadline']).toBeUndefined();
  }, 60_000);
});
