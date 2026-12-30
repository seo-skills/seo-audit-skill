/**
 * A crawl near the heap limit stops starting pages and scores what it has,
 * instead of dying with nothing to show. The limit is lowered (or the heap
 * reading faked) so a small local site trips it.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import v8 from 'node:v8';
import { runInNewContext } from 'node:vm';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Crawler } from './crawler.js';
import { GRAPH_BYTES_PER_LINK, HEAP_STOP_RATIO, SCORING_BYTES_PER_PAGE, scoringReserve } from './crawl-limits.js';
import { OldGenerationWatch, oldGenerationLimit, oldGenerationUsed, processOldGenerationLimit } from './heap.js';
import { Auditor } from '../audit/auditor.js';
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

/**
 * Make the old generation read these shares of its limit, one per reading,
 * the last one from then on, with no full collection seen in between (a
 * real one would bring the guard's reading down). Returns how many readings
 * were taken.
 */
function fakeOldGeneration(...shares: number[]): () => number {
  const limit = processOldGenerationLimit();
  const real = v8.getHeapSpaceStatistics();
  let readings = 0;
  vi.spyOn(v8, 'getHeapSpaceStatistics').mockImplementation(() => {
    const share = shares[Math.min(readings++, shares.length - 1)];
    return real.map((space) => ({ ...space, space_used_size: space.space_name === 'old_space' ? Math.ceil(limit * share) : 0 }));
  });
  const stop = v8.GCProfiler.prototype.stop;
  vi.spyOn(v8.GCProfiler.prototype, 'stop').mockImplementation(function (this: v8.GCProfiler) {
    return { ...stop.call(this), statistics: [] };
  });
  return () => readings;
}

const MiB = 1024 * 1024;

/** V8's collector, as `--expose-gc` gives it: a full collection, or a scavenge with `{ type: 'minor' }` */
function exposedGc(): (options?: { type: 'major' | 'minor' }) => void {
  v8.setFlagsFromString('--expose-gc');
  return runInNewContext('gc');
}

/**
 * Leave garbage in the old generation, as a crawl does: arrays of 8 MiB
 * that a scavenge promotes, each dropped before the next is made. V8 may
 * start a full collection of its own meanwhile, and that one keeps the
 * arrays that were alive while it marked: how many is up to its timing.
 */
function makeOldGarbage(gc: ReturnType<typeof exposedGc>, mib: number): void {
  for (let made = 0; made < mib; made += 8) {
    let array: number[] | undefined = new Array<number>(MiB).fill(1.5);
    gc({ type: 'minor' });
    gc({ type: 'minor' });
    array = undefined;
    void array;
  }
}

/**
 * Leave garbage that the last full collection counted as alive: 64 MiB held
 * through a collection and dropped after it. It stands for the documents a
 * crawl drops while V8 marks, without depending on when V8 does.
 */
function makeCountedGarbage(gc: ReturnType<typeof exposedGc>): void {
  let arrays: number[][] | undefined = Array.from({ length: 8 }, () => new Array<number>(MiB).fill(1.5));
  gc();
  arrays = undefined;
  void arrays;
}

/** Make every heap reading say the old generation is 90% full */
function fakeFullHeap(): void {
  fakeOldGeneration(0.9);
}

describe('the heap guard', () => {
  it('defaults to 85% of the old generation, with 0.1 MB kept for scoring each page', () => {
    expect(HEAP_STOP_RATIO).toBe(0.85);
    expect(SCORING_BYTES_PER_PAGE).toBe(0.1 * 1024 * 1024);
  });

  it('reads the old generation against its own limit, not the whole heap', () => {
    // V8's default split: the young generation is 3/67 of the heap, at most 192 MiB
    expect(oldGenerationLimit(4288 * MiB, '')).toBe(4096 * MiB);
    expect(oldGenerationLimit(8384 * MiB, '')).toBe(8192 * MiB);
    // --max-old-space-size names the old generation's limit; the young one is added on top
    expect(oldGenerationLimit(320 * MiB, '--max-old-space-size=128')).toBe(128 * MiB);
    expect(oldGenerationLimit(320 * MiB, '--max_old_space_size 128 --inspect')).toBe(128 * MiB);
    // The command line comes after NODE_OPTIONS and wins
    expect(oldGenerationLimit(448 * MiB, '--max-old-space-size=8192 --max-old-space-size=256')).toBe(256 * MiB);
    // A flag the runtime did not apply cannot raise the limit past the heap
    expect(oldGenerationLimit(4288 * MiB, '--max-old-space-size=16384')).toBe(4288 * MiB);
    // Three semi-spaces of the size given
    expect(oldGenerationLimit(176 * MiB, '--max-semi-space-size=16')).toBe(128 * MiB);
    // The young generation's contents are left out of the reading
    const spaces = v8.getHeapSpaceStatistics();
    const young = spaces.filter((space) => space.space_name.startsWith('new_')).reduce((n, space) => n + space.space_used_size, 0);
    const all = spaces.reduce((n, space) => n + space.space_used_size, 0);
    expect(Math.abs(oldGenerationUsed() - (all - young))).toBeLessThan(16 * MiB);
  });

  it('reads the bytes the last full collection kept, to the byte', () => {
    // The exact sums, on readings made up: the test below is on V8's own
    let used: Record<string, number> = { old_space: 100, code_space: 10, new_space: 50, new_large_object_space: 7 };
    let rounds: Array<Array<{ gcType: string; kept: Record<string, number> }>> = [];
    vi.spyOn(v8, 'getHeapSpaceStatistics').mockImplementation(
      () => Object.entries(used).map(([space_name, space_used_size]) => ({ space_name, space_used_size })) as v8.HeapSpaceInfo[]
    );
    vi.spyOn(v8.GCProfiler.prototype, 'stop').mockImplementation(
      () =>
        ({
          statistics: (rounds.shift() ?? []).map(({ gcType, kept }) => ({
            gcType,
            afterGC: { heapSpaceStatistics: Object.entries(kept).map(([spaceName, spaceUsedSize]) => ({ spaceName, spaceUsedSize })) },
          })),
        }) as unknown as v8.GCProfilerResult
    );
    const watch = new OldGenerationWatch();
    // None yet: what is there now, without the young generation
    expect(watch.read()).toBe(110);
    // A scavenge says nothing; of two full collections the last counts
    rounds = [[
      { gcType: 'MarkSweepCompact', kept: { old_space: 70, new_space: 9 } },
      { gcType: 'MarkSweepCompact', kept: { old_space: 40, code_space: 5, new_space: 30 } },
      { gcType: 'Scavenge', kept: { old_space: 90 } },
    ]];
    expect(watch.read()).toBe(45);
    // It stays the reading while garbage is made, and never exceeds the use
    used = { old_space: 300, new_space: 50 };
    expect(watch.read()).toBe(45);
    used = { old_space: 20, new_space: 50 };
    expect(watch.read()).toBe(20);
    // What is alive is the use right after a collection made for it
    used = { old_space: 33, code_space: 1, new_space: 50 };
    expect(watch.live()).toBe(34);
    used = { old_space: 300 };
    expect(watch.read()).toBe(34);
    watch.close();
  });

  it('reads what the last full collection kept, and what is alive when asked', () => {
    const gc = exposedGc();
    const watch = new OldGenerationWatch();
    try {
      gc();
      const kept = oldGenerationUsed();
      expect(Math.abs(watch.read() - kept)).toBeLessThan(MiB);
      // The current use counts garbage until the next full collection. V8 may
      // run one of its own at any moment, the last included: then make more
      for (let tries = 0; tries < 10 && oldGenerationUsed() - kept < 7 * MiB; tries++) makeOldGarbage(gc, 64);
      expect(oldGenerationUsed() - kept).toBeGreaterThanOrEqual(7 * MiB);
      // What is alive has not changed, whatever V8 collected meanwhile
      expect(Math.abs(watch.live() - kept)).toBeLessThan(MiB);
      // The cheap reading goes on from there: garbage made since is not in it
      expect(Math.abs(watch.read() - kept)).toBeLessThan(MiB);

      // What died since the last full collection is still in its reading
      makeCountedGarbage(gc);
      expect(watch.read() - kept).toBeGreaterThan(48 * MiB);
      expect(Math.abs(watch.live() - kept)).toBeLessThan(MiB);
      expect(Math.abs(watch.read() - kept)).toBeLessThan(MiB);
    } finally {
      watch.close();
    }
  });

  it('does not stop a crawl for garbage: only what a full collection keeps counts', async () => {
    const gc = exposedGc();
    // A site whose start page runs a full collection and whose every other
    // page leaves 32 MiB of garbage in the old generation, in this process
    const garbageServer = http.createServer((req, res) => {
      if (req.url === '/robots.txt') return void res.writeHead(404).end();
      if (req.url === '/') gc();
      else makeOldGarbage(gc, 32);
      const links = Array.from({ length: 12 }, (_, i) => `<a href="/p${i}">Page ${i}</a>`).join(' ');
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html lang="en"><head><title>Garbage ${req.url}</title></head><body><h1>Garbage</h1>${req.url === '/' ? links : '<a href="/">Home</a>'}</body></html>`);
    });
    await new Promise<void>((resolve) => garbageServer.listen(0, '127.0.0.1', resolve));
    try {
      const site = `http://127.0.0.1:${(garbageServer.address() as AddressInfo).port}/`;
      // The line 48 MiB above what is live now, with scoring's share for 13 pages:
      // two pages' garbage passes it, a full collection's reading never does
      gc();
      const line = oldGenerationUsed() + 13 * SCORING_BYTES_PER_PAGE + 48 * MiB;
      const crawler = new Crawler({ maxPages: 13, concurrency: 2, respectRobots: false, heapStopRatio: line / processOldGenerationLimit() });
      const pages = await crawler.crawl(site);
      expect(crawler.getReport().stoppedByMemory).toBe(false);
      expect(pages).toHaveLength(13);
    } finally {
      garbageServer.close();
    }
  }, 30_000);

  it('does not stop a crawl for what died since the last full collection', async () => {
    const gc = exposedGc();
    const garbageServer = http.createServer((req, res) => {
      makeCountedGarbage(gc);
      const links = Array.from({ length: 12 }, (_, i) => `<a href="/p${i}">Page ${i}</a>`).join(' ');
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html lang="en"><head><title>Dropped ${req.url}</title></head><body><h1>Dropped</h1>${links}</body></html>`);
    });
    await new Promise<void>((resolve) => garbageServer.listen(0, '127.0.0.1', resolve));
    try {
      gc();
      // 32 MiB of room: half of what each page leaves in the last collection's reading
      const line = oldGenerationUsed() + 13 * SCORING_BYTES_PER_PAGE + 32 * MiB;
      const crawler = new Crawler({ maxPages: 13, concurrency: 2, respectRobots: false, heapStopRatio: line / processOldGenerationLimit() });
      const pages = await crawler.crawl(`http://127.0.0.1:${(garbageServer.address() as AddressInfo).port}/`);
      expect(crawler.getReport().stoppedByMemory).toBe(false);
      expect(pages).toHaveLength(13);
    } finally {
      garbageServer.close();
    }
  }, 30_000);

  it('keeps more room free for pages with many links, and never less than before', () => {
    // 1,200 links a page: 2,000 pages were let in on 512 MB, and their graph did not fit
    expect(scoringReserve(2000, 2000 * 1200)).toBeGreaterThan(2000 * 1200 * GRAPH_BYTES_PER_LINK);
    expect(scoringReserve(2000, 2000 * 1200)).toBeGreaterThan(512 * MiB);
    for (const links of [0, 10, 100, 240]) expect(scoringReserve(500, 500 * links)).toBe(500 * SCORING_BYTES_PER_PAGE);
  });

  it('counts the links of the pages it fetched', async () => {
    const crawler = new Crawler({ maxPages: 13, concurrency: 2, respectRobots: false });
    await crawler.crawl(`${base}/`);
    expect((crawler as unknown as { linksSeen: number }).linksSeen).toBeGreaterThanOrEqual(12);
  }, 20_000);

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
    // Over the line until the stop is confirmed (one reading, then the two
    // that asking for what is alive takes), then the rest under
    const readings = fakeOldGeneration(0.9, 0.9, 0.9, 0.1);
    const crawler = new Crawler({ maxPages: 13, concurrency: 4, respectRobots: false });
    const pages = await crawler.crawl(`${base}/`);
    const report = crawler.getReport();
    expect(readings()).toBeGreaterThan(0);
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

  it('collects to make sure only once the cheap reading is over the line', async () => {
    // 5% under it: a reading that says more than there is would stop the program for a collection at every page
    fakeOldGeneration(HEAP_STOP_RATIO * 0.95);
    const live = vi.spyOn(OldGenerationWatch.prototype, 'live');
    const crawler = new Crawler({ maxPages: 13, concurrency: 2, respectRobots: false });
    expect(await crawler.crawl(`${base}/`)).toHaveLength(13);
    expect(live).not.toHaveBeenCalled();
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
