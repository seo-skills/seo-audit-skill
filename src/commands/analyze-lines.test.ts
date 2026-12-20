/**
 * `seomator crawl` stores one page per line, and `analyze` reads the pages
 * one at a time, parking each as it is read. A crawl stored in the old
 * single-document format analyses to the same result.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCrawl } from './crawl.js';
import { runAnalyze } from './analyze.js';
import { loadCrawl } from '../storage/index.js';
import { parkCounters, resetParkCounters } from '../crawler/park.js';
import type { AuditResult } from '../types.js';

let server: http.Server;
let base: string;
let dir: string;
let home: string;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'seomator-analyze-lines-'));
  home = mkdtempSync(join(tmpdir(), 'seomator-analyze-home-'));
  process.env['SEOMATOR_HOME'] = home;
  writeFileSync(join(dir, 'seomator.toml'), '[crawler]\ndelay_ms = 0\nper_host_delay_ms = 0\n\n[external_links]\nenabled = false\n');
  server = http.createServer((req, res) => {
    if (req.url === '/robots.txt') return void res.writeHead(404).end();
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(
      `<!doctype html><html lang="tr"><head><title>Sayfa ${req.url} — örnek</title><meta name="description" content="Bir örnek sayfa."></head>` +
        `<body><h1>Başlık ${req.url}</h1><p>${'Kelimeler ve cümleler. '.repeat(40)}</p><a href="/a">A</a> <a href="/b">B</a></body></html>`
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.close();
  rmSync(dir, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
});

afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = undefined;
});

async function analyze(id: string | undefined, stderr: string[] = []): Promise<AuditResult> {
  const stdout: string[] = [];
  vi.spyOn(process, 'cwd').mockReturnValue(dir);
  vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => void stdout.push(args.join(' ')));
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void stderr.push(args.join(' ')));
  await runAnalyze(id, { latest: false, save: false, json: true, verbose: false });
  vi.restoreAllMocks();
  return JSON.parse(stdout.join('\n')) as AuditResult;
}

describe('a crawl stored one page per line', () => {
  it('is analysed page by page, each page parked as it is read, as the old format was', async () => {
    vi.spyOn(process, 'cwd').mockReturnValue(dir);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await runCrawl(`${base}/`, { maxPages: 3, refresh: false, resume: false, verbose: false, output: dir });
    vi.restoreAllMocks();

    const files = readdirSync(join(dir, '.seomator', 'crawls'));
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/\.jsonl$/);
    const id = files[0].replace(/\.jsonl$/, '');

    resetParkCounters();
    const fromLines = await analyze(id);
    expect(fromLines.crawledPages).toBe(3);
    // Every page was parked as it was read: each is parsed once while its
    // rules run, and the start page once more for the score cap
    expect(parkCounters()).toEqual({ parses: 4, outsideWindow: 1 });

    // The same crawl in the old single-document format
    const stored = loadCrawl(dir, id)!;
    writeFileSync(join(dir, '.seomator', 'crawls', 'old-format.json'), JSON.stringify({ ...stored, id: 'old-format' }, null, 2));
    const fromDocument = await analyze('old-format');
    expect(fromDocument.overallScore).toBe(fromLines.overallScore);
    const verdicts = (result: AuditResult) =>
      result.categoryResults.flatMap((category) => category.results.map((r) => `${r.ruleId} ${r.details?.['pageUrl']} ${r.status} ${r.score}`));
    expect(verdicts(fromDocument)).toEqual(verdicts(fromLines));

    // A newer crawl cut short: analyze with no id says so and takes the newest it can read
    const cut = { ...stored, id: 'cut-short', timestamp: '2999-01-01T00:00:00.000Z' };
    const lines = [JSON.stringify({ kind: 'crawl', version: 2, id: cut.id, url: cut.url, project: cut.project, timestamp: cut.timestamp, config: {} })];
    writeFileSync(join(dir, '.seomator', 'crawls', 'cut-short.jsonl'), `${lines[0]}\n{"kind":"page","url":"${base}/"`);
    const stderr: string[] = [];
    const latest = await analyze(undefined, stderr);
    expect(latest.crawledPages).toBe(3);
    expect(stderr.join('\n')).toContain('Skipped a stored crawl that cannot be read: cut-short.jsonl has no end record');
    expect(stderr.join('\n')).toMatch(/Crawl ID: (?!cut-short)/);
  }, 60_000);
});
