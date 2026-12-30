/** `seomator crawl --resume`: a stopped crawl goes on from the pages it had, with the settings it started with */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as http from 'node:http';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { AddressInfo } from 'node:net';
import { crawlSite, runCrawl } from './crawl.js';
import { getDefaultConfig } from '../config/defaults.js';
import { resumeCrawlJournal, startCrawlJournal, type CrawlSettings } from '../storage/crawl-resume.js';
import { listCrawls, openCrawl } from '../storage/crawl-store.js';
import { RunJournal } from '../storage/run-journal.js';

const PAGES = 10;
let server: http.Server;
let base: string;
let dir: string;
let asked: string[] = [];
let onRequest: (url: string) => void = () => {};

beforeAll(async () => {
  server = http.createServer((req, res) => {
    if (!/^\/(p\/\d+)?$/.test(req.url!)) return void res.writeHead(404).end();
    asked.push(req.url!);
    onRequest(req.url!);
    const links = Array.from({ length: PAGES }, (_, i) => `<a href="/p/${i}">p${i}</a>`).join('');
    res.writeHead(200, { 'content-type': 'text/html' }).end(`<html lang="en"><head><title>${req.url}</title></head><body>${links}</body></html>`);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
afterAll(() => void server.close());
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seomator-crawl-resume-'));
  asked = [];
  onRequest = () => {};
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

const config = () => {
  const c = getDefaultConfig();
  Object.assign(c.crawler, { delay_ms: 0, per_host_delay_ms: 0, concurrency: 1 });
  return c;
};
const settings = (more: Partial<CrawlSettings> = {}): CrawlSettings => ({
  id: '2026-12-01-abc123', timestamp: '2026-12-01T10:00:00.000Z', url: base, maxPages: PAGES + 1, config: config(), ...more,
});
const journals = () => fs.readdirSync(path.join(dir, '.seomator/crawls')).filter((name) => name.endsWith('.resume.db'));

/** A crawl stopped once it had `after` pages */
async function stopped(after: number, more: Partial<CrawlSettings> = {}): Promise<void> {
  const first = settings(more);
  const journal = startCrawlJournal(dir, first)!;
  const controller = new AbortController();
  onRequest = () => {
    if (asked.length > after) controller.abort();
  };
  await expect(crawlSite(base, first.config, first.maxPages, { signal: controller.signal, answers: journal })).rejects.toThrow();
  journal.close();
  onRequest = () => {};
}

async function run(options: Partial<Parameters<typeof runCrawl>[1]> = {}): Promise<string> {
  const err: string[] = [];
  vi.spyOn(process, 'cwd').mockReturnValue(dir);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation((...line) => void err.push(line.join(' ')));
  await runCrawl(base, { refresh: false, resume: true, verbose: false, ...options });
  return err.join('\n');
}

describe('crawl --resume', () => {
  it('asks only for the pages it did not have, and stores the whole crawl under its first id', async () => {
    // The start page is asked for twice: where it redirects to is read before the crawl
    await stopped(5);
    const before = new Set(asked.slice(0, 5));
    expect(before.size).toBe(4);
    expect(listCrawls(dir)).toEqual([]);
    asked = [];

    // The limit given now is not the first run's, which is the one that holds
    const said = await run({ maxPages: 2 });
    expect(said).toContain('Resuming the interrupted crawl 2026-12-01-abc123 with its own settings: 4 pages are already here');
    expect(asked.filter((url) => url !== '/' && before.has(url))).toEqual([]);

    const crawl = openCrawl(dir, '2026-12-01-abc123')!;
    expect(crawl.timestamp).toBe('2026-12-01T10:00:00.000Z');
    expect([...crawl.pages()].map((p) => new URL(p.url).pathname).sort()).toEqual(['/', ...Array.from({ length: PAGES }, (_, i) => `/p/${i}`)].sort());
    // Complete: nothing is left to continue
    expect(journals()).toEqual([]);
  }, 30_000);

  it('says when there is nothing to resume, and crawls', async () => {
    expect(await run({ maxPages: 2 })).toContain('No interrupted crawl of');
    expect(listCrawls(dir)).toHaveLength(1);
    expect(journals()).toEqual([]);
  }, 30_000);

  it('takes the last crawl of this URL, and never one that is running', () => {
    startCrawlJournal(dir, settings({ id: 'other', url: 'https://example.com/' }))!.close();
    expect(resumeCrawlJournal(dir, base)).toBeNull();

    startCrawlJournal(dir, settings({ id: 'mine' }))!.close();
    const file = path.join(dir, '.seomator/crawls/mine.resume.db');
    const journal = RunJournal.openAt(file)!;
    // The test runner's parent: alive, and not this process
    journal.claim({ ...(journal.settings as object), pid: process.ppid });
    journal.close();
    expect(resumeCrawlJournal(dir, base)).toBeNull();

    // Whoever reads the crawls still can: the journal alone is private
    expect(fs.statSync(path.join(dir, '.seomator/crawls')).mode & 0o055).toBe(0o777 & ~process.umask() & 0o055);

    const again = RunJournal.openAt(file)!;
    again.claim({ ...(again.settings as object), pid: 2 ** 30 });
    again.close();
    const taken = resumeCrawlJournal(dir, base)!;
    expect(taken.settings.id).toBe('mine');
    taken.journal.close();
  });

  it('lets one of two processes have it', () => {
    startCrawlJournal(dir, settings())!.close();
    const file = path.join(dir, '.seomator/crawls/2026-12-01-abc123.resume.db');
    const [one, two] = [RunJournal.openAt(file)!, RunJournal.openAt(file)!];
    expect(one.claim({ pid: 1 })).toBe(true);
    expect(two.claim({ pid: 2 })).toBe(false);
    one.close();
    two.close();
  });

  it('forgets a crawl stopped over a week ago when the next one starts', () => {
    startCrawlJournal(dir, settings({ id: 'old' }))!.close();
    const old = new Date(Date.now() - 8 * 86_400_000);
    for (const name of fs.readdirSync(path.join(dir, '.seomator/crawls'))) fs.utimesSync(path.join(dir, '.seomator/crawls', name), old, old);
    startCrawlJournal(dir, settings({ id: 'new' }))!.close();
    expect(journals()).toEqual(['new.resume.db']);
  });
});
