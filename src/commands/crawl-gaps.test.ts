/**
 * `crawl` stores how many pages it could not get, and `analyze` counts them:
 * in the coverage line and the `--min-coverage` gate, as `audit --crawl` does.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crawlWarnings, runCrawl } from './crawl.js';
import { runAnalyze, type AnalyzeOptions } from './analyze.js';
import type { CrawlReport } from '../crawler/crawler.js';
import type { AuditResult } from '../types.js';

let server: http.Server;
let base: string;
let dir: string;
let robots = '';
const pages = ['/a', '/b', '/gone'];

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'seomator-crawl-gaps-'));
  writeFileSync(join(dir, 'seomator.toml'), '[crawler]\ndelay_ms = 0\nper_host_delay_ms = 0\n[external_links]\nenabled = false\n[ci]\nfail_under = 0\n');
  server = http.createServer((req, res) => {
    if (req.url === '/robots.txt') return void res.writeHead(200, { 'content-type': 'text/plain' }).end(robots);
    // The connection drops: a page that failed to load
    if (req.url === '/gone') return void req.socket.destroy();
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(`<html lang="en"><head><title>${req.url}</title></head><body>${pages.map((p) => `<a href="${p}">${p}</a>`).join('')}</body></html>`);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
afterAll(() => {
  server.close();
  rmSync(dir, { recursive: true, force: true });
});
afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = undefined;
  robots = '';
});

function capture(): { out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  vi.spyOn(process, 'cwd').mockReturnValue(dir);
  vi.spyOn(console, 'log').mockImplementation((...line) => void out.push(line.join(' ')));
  vi.spyOn(console, 'error').mockImplementation((...line) => void err.push(line.join(' ')));
  return { out, err };
}

const crawl = (more = {}) => runCrawl(base, { maxPages: 10, refresh: false, resume: false, verbose: false, ...more });

async function analyze(options: Partial<AnalyzeOptions>) {
  const { out, err } = capture();
  await runAnalyze(undefined, { latest: true, save: false, json: true, verbose: false, ...options });
  return { result: JSON.parse(out.join('\n')) as AuditResult, err: err.join('\n'), exitCode: process.exitCode };
}

describe('analyze of a crawl that missed pages', () => {
  it('counts them, says so, and gates on --min-coverage', async () => {
    capture();
    await crawl();
    vi.restoreAllMocks();

    const plain = await analyze({});
    expect(plain.result.coverage).toMatchObject({ attempted: 4, measured: 3, failed: 1, rateLimited: 0, notFetched: 0 });
    expect(plain.err).toContain('Measured 3 of 4 pages (75%)');
    expect(plain.exitCode).toBe(0);

    const gated = await analyze({ minCoverage: 90 });
    expect(gated.exitCode).toBe(1);
    expect(gated.err).toContain('Exit 1: measured 3 of 4 pages; min-coverage 90');
    expect((await analyze({ minCoverage: 75 })).exitCode).toBe(0);
  }, 30_000);
});

describe('crawl --ignore-crawl-delay', () => {
  it('says how long the delay may take, and skips it when told to', async () => {
    robots = 'User-agent: *\nCrawl-delay: 3\n';
    const slow = capture();
    const start = Date.now();
    await crawl({ maxPages: 2 });
    expect(Date.now() - start).toBeGreaterThan(2_900);
    expect(slow.err.join('\n')).toContain('asks for 3 s between requests. This crawl may take up to');
    vi.restoreAllMocks();

    const fast = capture();
    const again = Date.now();
    await crawl({ maxPages: 2, ignoreCrawlDelay: true });
    expect(Date.now() - again).toBeLessThan(2_900);
    expect(fast.err.join('\n')).not.toContain('asks for');
  }, 30_000);
});

describe('the rate-limit warning', () => {
  const report = (n: number): CrawlReport => ({
    rateLimitedPages: Array.from({ length: n }, (_, i) => `/${i}`),
    rateLimitedHosts: [], notFetched: [], abandonedHosts: [], crawlDelay: null, stoppedByDeadline: false,
  });
  it('counts in plain English', () => {
    expect(crawlWarnings(report(1), 5)).toEqual(['1 page stayed rate-limited after its retries.']);
    expect(crawlWarnings(report(2), 5)).toEqual(['2 pages stayed rate-limited after their retries.']);
  });
});
