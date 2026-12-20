import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { saveCrawl, loadCrawl, listCrawls, getLatestCrawl, openCrawl, openCrawlWriter } from './crawl-store.js';
import { constants } from 'node:buffer';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

describe('crawl-store', () => {
  const testDir = path.join(os.tmpdir(), 'seomator-crawl-test-' + Date.now());

  beforeEach(() => {
    fs.mkdirSync(testDir, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(testDir, { recursive: true, force: true });
  });

  it('should save and load a crawl', () => {
    const crawl = {
      id: '2025-01-23-abc123',
      url: 'https://example.com',
      project: 'test',
      timestamp: new Date().toISOString(),
      config: {},
      pages: [],
      stats: { totalPages: 0, duration: 0, errorCount: 0 },
    };

    saveCrawl(testDir, crawl);
    const loaded = loadCrawl(testDir, crawl.id);

    expect(loaded).toEqual(crawl);
  });

  it('should list all crawls', () => {
    const crawl1 = {
      id: '2025-01-23-aaa111',
      url: 'https://example.com',
      project: 'test',
      timestamp: '2025-01-23T10:00:00Z',
      config: {},
      pages: [],
      stats: { totalPages: 0, duration: 0, errorCount: 0 },
    };
    const crawl2 = {
      id: '2025-01-23-bbb222',
      url: 'https://example.com',
      project: 'test',
      timestamp: '2025-01-23T11:00:00Z',
      config: {},
      pages: [],
      stats: { totalPages: 0, duration: 0, errorCount: 0 },
    };

    saveCrawl(testDir, crawl1);
    saveCrawl(testDir, crawl2);

    const list = listCrawls(testDir);
    expect(list).toHaveLength(2);
  });

  it('should return null for non-existent crawl', () => {
    const loaded = loadCrawl(testDir, 'non-existent-id');
    expect(loaded).toBeNull();
  });

  it('should return empty array when no crawls exist', () => {
    const list = listCrawls(testDir);
    expect(list).toEqual([]);
  });

  it('should list crawls sorted by timestamp descending', () => {
    const crawl1 = {
      id: '2025-01-23-aaa111',
      url: 'https://example.com',
      project: 'test',
      timestamp: '2025-01-23T10:00:00Z',
      config: {},
      pages: [],
      stats: { totalPages: 5, duration: 1000, errorCount: 0 },
    };
    const crawl2 = {
      id: '2025-01-23-bbb222',
      url: 'https://example.com',
      project: 'test',
      timestamp: '2025-01-23T11:00:00Z',
      config: {},
      pages: [],
      stats: { totalPages: 10, duration: 2000, errorCount: 1 },
    };

    saveCrawl(testDir, crawl1);
    saveCrawl(testDir, crawl2);

    const list = listCrawls(testDir);
    expect(list[0].id).toBe('2025-01-23-bbb222'); // More recent first
    expect(list[1].id).toBe('2025-01-23-aaa111');
  });

  it('should get the latest crawl', () => {
    const crawl1 = {
      id: '2025-01-23-aaa111',
      url: 'https://example.com',
      project: 'test',
      timestamp: '2025-01-23T10:00:00Z',
      config: {},
      pages: [],
      stats: { totalPages: 0, duration: 0, errorCount: 0 },
    };
    const crawl2 = {
      id: '2025-01-23-bbb222',
      url: 'https://example.com',
      project: 'test',
      timestamp: '2025-01-23T11:00:00Z',
      config: {},
      pages: [],
      stats: { totalPages: 0, duration: 0, errorCount: 0 },
    };

    saveCrawl(testDir, crawl1);
    saveCrawl(testDir, crawl2);

    const latest = getLatestCrawl(testDir);
    expect(latest?.id).toBe('2025-01-23-bbb222');
  });

  it('should return null when getting latest crawl from empty directory', () => {
    const latest = getLatestCrawl(testDir);
    expect(latest).toBeNull();
  });

  it('should include correct summary fields in list', () => {
    const crawl = {
      id: '2025-01-23-abc123',
      url: 'https://example.com',
      project: 'my-project',
      timestamp: '2025-01-23T10:00:00Z',
      config: { crawler: { max_pages: 20 } },
      pages: [
        { url: 'https://example.com', status: 200, html: '', headers: {}, depth: 0, loadTime: 100 },
      ],
      stats: { totalPages: 15, duration: 5000, errorCount: 2 },
    };

    saveCrawl(testDir, crawl);
    const list = listCrawls(testDir);

    expect(list).toHaveLength(1);
    expect(list[0]).toEqual({
      id: '2025-01-23-abc123',
      url: 'https://example.com',
      project: 'my-project',
      timestamp: '2025-01-23T10:00:00Z',
      totalPages: 15,
    });
  });
});

describe('crawl-store: one page per line', () => {
  const dir = path.join(os.tmpdir(), 'seomator-crawl-lines-' + Date.now());
  const crawlsDir = path.join(dir, '.seomator', 'crawls');
  const header = { url: 'https://example.com/', project: 'lines', timestamp: '2026-12-01T10:00:00Z', config: {} };
  const page = (n: number, html = `<html><body><p>Sayfa ${n} — 日本語</p></body></html>`) => ({
    url: `https://example.com/p${n}`,
    status: 200,
    html,
    headers: { 'content-type': 'text/html' },
    depth: 0,
    loadTime: 10 + n,
  });

  beforeEach(() => fs.mkdirSync(dir, { recursive: true }));
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('writes one record per line, and reads the pages back one at a time', () => {
    const pages = [page(1), page(2, 'line\nbreaks\r\nand "quotes"'), page(3)];
    saveCrawl(dir, { id: 'c-lines', ...header, pages, stats: { totalPages: 3, duration: 5, errorCount: 0 } });

    expect(fs.readdirSync(crawlsDir)).toEqual(['c-lines.jsonl']);
    const lines = fs.readFileSync(path.join(crawlsDir, 'c-lines.jsonl'), 'utf8').trimEnd().split('\n');
    expect(lines).toHaveLength(5);
    expect(JSON.parse(lines[0])).toMatchObject({ kind: 'crawl', id: 'c-lines' });
    expect(JSON.parse(lines[4])).toEqual({ kind: 'end', stats: { totalPages: 3, duration: 5, errorCount: 0 } });

    const opened = openCrawl(dir, 'c-lines')!;
    expect(opened).toMatchObject({ id: 'c-lines', pageCount: 3, stats: { totalPages: 3 } });
    const read = opened.pages();
    expect(read.next().value).toEqual(pages[0]);
    expect([...read]).toEqual(pages.slice(1));
    expect(loadCrawl(dir, 'c-lines')?.pages).toEqual(pages);
  });

  it('keeps reading a crawl stored as one JSON document', () => {
    fs.mkdirSync(crawlsDir, { recursive: true });
    const legacy = { id: 'c-old', ...header, timestamp: '2026-11-01T10:00:00Z', pages: [page(1), page(2)], stats: { totalPages: 2, duration: 9, errorCount: 1 } };
    fs.writeFileSync(path.join(crawlsDir, 'c-old.json'), JSON.stringify(legacy, null, 2));
    saveCrawl(dir, { id: 'c-new', ...header, pages: [page(3)], stats: { totalPages: 1, duration: 1, errorCount: 0 } });

    expect(loadCrawl(dir, 'c-old')).toEqual(legacy);
    expect([...openCrawl(dir, 'c-old')!.pages()]).toEqual(legacy.pages);
    expect(listCrawls(dir).map((c) => [c.id, c.totalPages])).toEqual([
      ['c-new', 1],
      ['c-old', 2],
    ]);
    expect(getLatestCrawl(dir)?.id).toBe('c-new');
  });

  it('is not readable until it is finished, and leaves nothing behind when aborted', () => {
    const writer = openCrawlWriter(dir, { id: 'c-open', ...header });
    writer.writePage(page(1));
    expect(listCrawls(dir)).toEqual([]);
    expect(openCrawl(dir, 'c-open')).toBeNull();
    writer.abort();
    expect(fs.readdirSync(crawlsDir)).toEqual([]);

    const done = openCrawlWriter(dir, { id: 'c-done', ...header });
    done.writePage(page(1));
    done.finish({ totalPages: 1, duration: 1, errorCount: 0 });
    expect(listCrawls(dir).map((c) => c.id)).toEqual(['c-done']);
  });

  it('reads a crawl larger than the longest string one JSON.parse can take', () => {
    // ASCII, so characters equal bytes; one page carries characters outside Latin-1
    const big = `<html><body>${'x'.repeat((1 << 20) - 30)}</body></html>`;
    const count = Math.ceil(constants.MAX_STRING_LENGTH / big.length) + 2;
    const writer = openCrawlWriter(dir, { id: 'c-big', ...header });
    for (let n = 0; n < count; n++) writer.writePage(page(n, n === count - 1 ? `${big}<p>Çay şeker 日本語</p>` : big));
    writer.finish({ totalPages: count, duration: 1, errorCount: 0 });
    const file = path.join(crawlsDir, 'c-big.jsonl');
    expect(fs.statSync(file).size).toBeGreaterThan(constants.MAX_STRING_LENGTH);

    let read = 0;
    let last = '';
    for (const stored of openCrawl(dir, 'c-big')!.pages()) {
      expect(stored.url).toBe(`https://example.com/p${read}`);
      read++;
      last = stored.html;
    }
    expect(read).toBe(count);
    expect(last.endsWith('<p>Çay şeker 日本語</p>')).toBe(true);
    expect(listCrawls(dir)[0]).toMatchObject({ id: 'c-big', totalPages: count });
  }, 120_000);
});
