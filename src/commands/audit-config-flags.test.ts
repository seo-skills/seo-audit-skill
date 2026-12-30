/**
 * `audit` used to pass its flag defaults to the config loader as overrides,
 * so `[crawler] max_pages`, `concurrency` and `timeout_ms` in seomator.toml
 * never reached it. Only a flag the user typed overrides the file now.
 */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runAudit, type AuditOptions } from './audit.js';

afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = undefined;
});

async function crawlRun(toml: string, explicitFlags: AuditOptions['explicitFlags'], maxPages = 10) {
  const links = Array.from({ length: 80 }, (_, i) => `<a href="/p${i}">p${i}</a>`).join('');
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(req.url === '/' ? `<html><head><title>Home</title></head><body>${links}</body></html>` : `<html><head><title>${req.url}</title></head><body>leaf</body></html>`);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  const configPath = join(mkdtempSync(join(tmpdir(), 'seomator-flags-')), 'seomator.toml');
  writeFileSync(configPath, toml);
  const out: string[] = [];
  vi.spyOn(console, 'log').mockImplementation((...a) => void out.push(a.join(' ')));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    await runAudit(url, {
      json: false, crawl: true, maxPages, concurrency: 3, timeout: 30000, verbose: false,
      refresh: false, resume: false, save: false, format: 'json', failUnder: 0, config: configPath,
      explicitFlags,
    });
  } finally {
    vi.restoreAllMocks();
    server.close();
  }
  return JSON.parse(out.join('\n'));
}

describe('audit reads [crawler] from seomator.toml', () => {
  it('uses max_pages from the file when -m is not typed', async () => {
    const result = await crawlRun('[crawler]\nmax_pages = 15\ndelay_ms = 0\nper_host_delay_ms = 0\n', {});
    expect(result.run.maxPages).toBe(15);
    expect(result.crawledPages).toBe(15);
  }, 60000);

  it('lets a typed -m win over the file', async () => {
    const result = await crawlRun('[crawler]\nmax_pages = 15\ndelay_ms = 0\nper_host_delay_ms = 0\n', { maxPages: true }, 4);
    expect(result.run.maxPages).toBe(4);
  }, 60000);
});

describe('audit checks sitemap URLs a crawl did not reach, unless told not to', () => {
  // Options built from the config open the link cache under SEOMATOR_HOME
  let home: string;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'seomator-sitemap-home-'));
    process.env['SEOMATOR_HOME'] = home;
  });
  afterEach(() => {
    delete process.env['SEOMATOR_HOME'];
    rmSync(home, { recursive: true, force: true });
  });

  async function sitemapRun(toml: string, extra: Partial<AuditOptions>) {
    const requests: string[] = [];
    const server = http.createServer((req, res) => {
      requests.push(`${req.method} ${req.url}`);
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
        return void res.end('<html><head><title>Home</title></head><body>home</body></html>');
      }
      res.writeHead(404).end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    const configPath = join(mkdtempSync(join(tmpdir(), 'seomator-sitemap-flag-')), 'seomator.toml');
    writeFileSync(configPath, toml);
    const out: string[] = [];
    const err: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...a) => void out.push(a.join(' ')));
    vi.spyOn(console, 'error').mockImplementation((...a) => void err.push(a.join(' ')));
    try {
      await runAudit(url, {
        json: false, crawl: true, maxPages: 5, concurrency: 1, timeout: 30000, verbose: false,
        refresh: false, resume: false, save: false, format: 'json', failUnder: 0, config: configPath,
        explicitFlags: {},
        ...extra,
      });
    } finally {
      vi.restoreAllMocks();
      server.close();
    }
    return { result: JSON.parse(out.join('\n')), requests, stderr: err.join('\n') };
  }
  const asked = (requests: string[]) => requests.filter((r) => r.endsWith(' /listed-only'));

  it('checks them when the flag is not typed', async () => {
    const { result, requests } = await sitemapRun('[crawler]\ndelay_ms = 0\ncrawl_sitemap_urls = false\n', {});
    expect(result.run.checkSitemapUrls).toBe(true);
    expect(asked(requests).length).toBeGreaterThan(0);
    expect(result.coverage).toMatchObject({ sitemapEligible: 1, sitemapChecked: 1 });
  }, 60000);

  it('audits them as pages unless told to only check them, by flag or config', async () => {
    const { result, requests } = await sitemapRun('[crawler]\ndelay_ms = 0\n', {});
    expect(result.run).toMatchObject({ checkSitemapUrls: true, crawlSitemapUrls: true });
    expect(result.coverage).toMatchObject({ sitemapPages: 1, measured: 2 });
    expect(result.coverage.sitemapEligible).toBeUndefined();
    expect(asked(requests)[0]).toBe('GET /listed-only');
    for (const [toml, flags] of [['', { crawlSitemapUrls: false }], ['crawl_sitemap_urls = false\n', {}]] as const) {
      const off = await sitemapRun(`[crawler]\ndelay_ms = 0\n${toml}`, flags);
      expect(off.result.run.crawlSitemapUrls).toBe(false);
      expect(off.result.coverage).toMatchObject({ measured: 1, sitemapChecked: 1 });
      expect(off.result.coverage.sitemapPages).toBeUndefined();
    }
  }, 60000);

  it('skips them with --no-check-sitemap-urls', async () => {
    const { result, requests } = await sitemapRun('[crawler]\ndelay_ms = 0\n', { checkSitemapUrls: false });
    expect(result.run.checkSitemapUrls).toBe(false);
    expect(asked(requests)).toEqual([]);
  }, 60000);

  it('skips them when seomator.toml says check_sitemap_urls = false and no flag is typed', async () => {
    const { result, requests } = await sitemapRun('[crawler]\ndelay_ms = 0\ncheck_sitemap_urls = false\n', {});
    expect(result.run.checkSitemapUrls).toBe(false);
    expect(asked(requests)).toEqual([]);
  }, 60000);

  it('says on stderr that it is checking them, when it starts and when it ends', async () => {
    const progress: string[] = [];
    vi.spyOn(process.stderr, 'write').mockImplementation(((chunk: unknown) => void progress.push(String(chunk))) as never);
    // --verbose with --format json: no bar, so plain progress lines on stderr
    const { result } = await sitemapRun('[crawler]\ndelay_ms = 0\n', { verbose: true, crawlSitemapUrls: false });
    expect(result.coverage).toMatchObject({ sitemapChecked: 1 });
    const lines = progress.join('').split('\n').filter((line) => line.includes('sitemap URLs:'));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('checking sitemap URLs: 0 of 1');
    expect(lines[1]).toContain('checked sitemap URLs: 1 of 1');
  }, 60000);

  it('says the flag does nothing on a single page, which never checks them', async () => {
    const { result, requests, stderr } = await sitemapRun('', { crawl: false, checkSitemapUrls: false });
    expect(result.run.checkSitemapUrls).toBeUndefined();
    expect(asked(requests)).toEqual([]);
    expect(stderr).toContain('--no-check-sitemap-urls has no effect without --crawl');
  }, 60000);

  it('says the same of the crawl limits, and of --save, on a run that prints JSON', async () => {
    const { stderr } = await sitemapRun('', { crawl: false, maxDuration: 5, minCoverage: 50, ignoreCrawlDelay: true, saveExplicit: true, save: false });
    for (const flag of ['--max-duration', '--min-coverage', '--ignore-crawl-delay']) expect(stderr).toContain(`${flag} has no effect without --crawl`);
    expect(stderr).toContain('--save is deprecated');
  }, 60000);
});
