/**
 * `db migrate` imports a crawl whole or not at all. A stored crawl with a
 * damaged line used to leave the pages before it in the project database,
 * under a crawl still marked running, and the next run skipped it as
 * migrated.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrateJsonToSqlite } from './json-to-sqlite.js';
import { saveCrawl, type StoredPage } from '../crawl-store.js';
import { ProjectDatabase } from '../project-db/index.js';

let home: string;
let work: string;
let previousHome: string | undefined;

const PAGES = 150;
const pages: StoredPage[] = Array.from({ length: PAGES }, (_, i) => ({
  url: `https://example.com/p${i}`,
  status: 200,
  html: `<!doctype html><html><head><title>Page ${i}</title></head><body><h1>${i}</h1></body></html>`,
  headers: {},
  depth: 1,
  loadTime: 1,
}));

function store(id: string): string {
  saveCrawl(work, {
    id,
    url: 'https://example.com/',
    project: 'example',
    timestamp: '2026-12-01T00:00:00.000Z',
    config: {},
    pages,
    stats: { totalPages: PAGES, duration: 1, errorCount: 0 },
  });
  return join(work, '.seomator', 'crawls', `${id}.jsonl`);
}

/** What the project database holds for a crawl: its status and page count, or null */
function stored(id: string): { status: string; pages: number } | null {
  const db = new ProjectDatabase('example.com');
  try {
    const crawl = db.getCrawl(id);
    return crawl ? { status: crawl.status, pages: db.getPageCount(crawl.id) } : null;
  } finally {
    db.close();
  }
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'seomator-mig-home-'));
  work = mkdtempSync(join(tmpdir(), 'seomator-mig-work-'));
  previousHome = process.env['SEOMATOR_HOME'];
  process.env['SEOMATOR_HOME'] = home;
});

afterEach(() => {
  if (previousHome === undefined) delete process.env['SEOMATOR_HOME'];
  else process.env['SEOMATOR_HOME'] = previousHome;
  rmSync(home, { recursive: true, force: true });
  rmSync(work, { recursive: true, force: true });
});

describe('db migrate of a damaged crawl', () => {
  it('imports nothing of it, reports it, and imports it whole once the file is good', () => {
    const file = store('damaged');
    const good = readFileSync(file, 'utf8');
    const lines = good.split('\n');
    // Page 120, after a full batch of 100 has gone in
    lines[121] = lines[121].slice(0, 40);
    writeFileSync(file, lines.join('\n'));

    const first = migrateJsonToSqlite(work, {});
    expect(first.crawlsMigrated).toBe(0);
    expect(first.crawlErrors).toHaveLength(1);
    expect(first.crawlErrors[0]).toMatch(/^damaged\.jsonl: /);
    expect(stored('damaged')).toBeNull();

    // Run again on the same file: still an error, never a skip
    const again = migrateJsonToSqlite(work, {});
    expect(again).toMatchObject({ crawlsMigrated: 0, crawlsSkipped: 0 });
    expect(again.crawlErrors).toHaveLength(1);

    writeFileSync(file, good);
    const fixed = migrateJsonToSqlite(work, {});
    expect(fixed).toMatchObject({ crawlsMigrated: 1, crawlsSkipped: 0, crawlErrors: [] });
    expect(stored('damaged')).toEqual({ status: 'completed', pages: PAGES });
  });

  it('imports again a crawl an earlier run left part-way', () => {
    store('partway');
    // As the import before this fix left it: running, with the first pages in
    const db = new ProjectDatabase('example.com');
    db.getOrCreateProject('example');
    const crawl = db.createCrawl({ crawlId: 'partway', startUrl: 'https://example.com/', config: {} });
    db.insertPages(
      crawl.id,
      pages.slice(0, 100).map((page) => ({ url: page.url, statusCode: page.status, depth: page.depth, html: page.html, headers: page.headers, loadTimeMs: 1 }))
    );
    db.close();
    expect(stored('partway')).toEqual({ status: 'running', pages: 100 });

    const run = migrateJsonToSqlite(work, {});
    expect(run).toMatchObject({ crawlsMigrated: 1, crawlsSkipped: 0, crawlErrors: [] });
    expect(stored('partway')).toEqual({ status: 'completed', pages: PAGES });

    // A completed crawl is a skip from then on
    expect(migrateJsonToSqlite(work, {})).toMatchObject({ crawlsMigrated: 0, crawlsSkipped: 1 });
  });
});
