/**
 * A crawl stored while it runs: the same audit as one stored at its end, and
 * a readable one when the end never comes.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import '../rules/loader.js';
import { Auditor } from '../auditor.js';
import { getAuditDetail, listAudits } from '../dashboard/queries.js';
import { bundleCli } from '../test-bundle.js';
import { AuditsDatabase } from './audits-db/index.js';
import { tempDatabase } from './audits-db/test-fixtures.js';
import { AuditWriter } from './audit-writer.js';
import { saveAuditToDatabase } from './save-audit.js';

const PAGES = 24;
let server: http.Server;
let base: string;
/** Milliseconds each page takes to answer */
let delay = 0;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const match = /^\/(?:p\/(\d+))?$/.exec(req.url ?? '');
    if (!match || Number(match[1] ?? 0) >= PAGES) return void res.writeHead(404, { 'content-type': 'text/html' }).end('<!doctype html><title>x</title>');
    const n = Number(match[1] ?? 0);
    const links = Array.from({ length: PAGES }, (_, i) => `<a href="/p/${i}">Page ${i}</a>`).join(' ');
    setTimeout(() => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(
        `<!doctype html><html lang="en"><head><title>${n % 5 === 0 ? 'Shared title' : `Page ${n}`}</title></head>` +
          `<body><main><h1>Page ${n}</h1><p>${`Words of page ${n}. `.repeat(30)}</p>${links}</main></body></html>`
      );
    }, delay);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
afterAll(() => server?.close());

const cleanups: Array<() => void> = [];
afterEach(() => {
  delay = 0;
  vi.restoreAllMocks();
  cleanups.splice(0).forEach((cleanup) => cleanup());
});

function open() {
  const t = tempDatabase();
  cleanups.push(t.cleanup);
  return t;
}

const options = { perHostDelayMs: 0, delayMs: 0, measureCwv: false, externalLinks: { enabled: false } } as const;

/** What a stored audit says, without its ids and times */
function readable(db: AuditsDatabase, auditId: string) {
  const { audit, result, ruleMetadata } = getAuditDetail(db, auditId)!;
  const { id: _i, auditId: _a, startedAt: _s, completedAt: _c, ...row } = audit;
  const { timestamp: _t, extras: _e, ...rest } = result;
  const pages = db.listPages(audit.id, { limit: -1 }).pages.map(({ id, auditId: _, ...page }) => ({ page, findings: db.getPageFindings(id) }));
  return { row, rest, ruleMetadata, pages };
}

describe('storing a crawl while it runs', () => {
  it('ends as the audit a save at the end would have stored', async () => {
    const { db } = open();
    const writer = AuditWriter.begin(base, { db });
    expect(db.getAudit(writer.auditId)).toMatchObject({ status: 'running' });
    let seen = 0;
    const auditor = new Auditor({
      ...options,
      recorder: writer,
      // The site-wide rules run last; by then every page is on disk
      onPageComplete: () => {
        if (seen++ > 0) return;
        writer.flush();
        expect(db.listPages(1).total).toBe(PAGES);
      },
    });
    const result = await auditor.auditWithCrawl(base, PAGES, 3);
    const written = writer.complete(result);
    const whole = saveAuditToDatabase(result, { db, pages: auditor.getPageRecords() });

    expect(db.getAudit(written.auditId)!.status).toBe('completed');
    expect(readable(db, written.auditId)).toEqual(readable(db, whole.auditId));
    // and the stored audit says what the run said
    const stored = getAuditDetail(db, written.auditId)!.result;
    expect(stored.overallScore).toBe(result.overallScore);
    for (const category of result.categoryResults) {
      const { score, passCount, warnCount, failCount, notMeasuredCount } = category;
      expect(stored.categoryResults.find((c) => c.categoryId === category.categoryId)).toMatchObject({ score, passCount, warnCount, failCount, notMeasuredCount });
    }
    expect(db.getPageByUrl(written.id, `${base}p/3`)).toMatchObject({
      statusCode: 200, title: 'Page 3', h1: 'Page 3', depth: 1, inlinks: PAGES - 1, indexability: 'indexable', lang: 'en',
    });
  }, 60_000);

  it('keeps what a cancelled run scored, as an interrupted audit no list or comparison picks up', async () => {
    const { db } = open();
    delay = 30;
    const controller = new AbortController();
    const writer = AuditWriter.begin(base, { db });
    let recorded = 0;
    const recorder = {
      page: (...args: Parameters<AuditWriter['page']>) => {
        writer.page(...args);
        if (++recorded === 6) controller.abort();
      },
    };
    await expect(new Auditor({ ...options, recorder, signal: controller.signal }).auditWithCrawl(base, PAGES, 2)).rejects.toThrow();
    expect(writer.interrupt()).toBe(writer.auditId);

    const audit = db.getAudit(writer.auditId)!;
    expect(audit).toMatchObject({ status: 'interrupted', pagesAudited: recorded });
    expect(audit.overallScore).toBeGreaterThan(0);
    const detail = getAuditDetail(db, writer.auditId)!;
    expect(detail.result.warnings![0]).toContain(`interrupted after ${recorded} pages`);
    expect(detail.result.categoryResults.length).toBeGreaterThan(10);
    expect(listAudits(db)).toEqual([]);
    expect(listAudits(db, { status: 'all' })).toHaveLength(1);
    expect(db.getLatestAudit('127.0.0.1')).toBeNull();
  }, 60_000);

  it('leaves nothing of a run that scored no page', () => {
    const { db } = open();
    expect(AuditWriter.begin(base, { db }).interrupt()).toBeNull();
    expect(db.getAuditCount()).toBe(0);
  });

  it('keeps pages waiting while another process holds the write lock', async () => {
    const { db, file } = open();
    db.getDb().pragma('busy_timeout = 0');
    const writer = AuditWriter.begin(base, { db });
    const other = new Database(file);
    cleanups.push(() => other.close());
    other.exec('BEGIN IMMEDIATE');
    const result = await new Auditor({ ...options, recorder: writer }).auditWithCrawl(base, 12, 3);
    writer.flush();
    expect(db.listPages(1).total).toBe(0);
    other.exec('COMMIT');
    writer.complete(result);
    expect(db.listPages(1).total).toBe(12);
    expect(db.getResultCounts(1).total).toBe(db.getAudit(writer.auditId)!.totalRules);
  }, 60_000);

  it('stores the finished result whole when storing page by page failed', async () => {
    const { db } = open();
    const writer = AuditWriter.begin(base, { db });
    db.getDb().exec('ALTER TABLE audit_findings RENAME TO elsewhere');
    const auditor = new Auditor({ ...options, recorder: writer });
    const result = await auditor.auditWithCrawl(base, 12, 3);
    writer.flush();
    db.getDb().exec('ALTER TABLE elsewhere RENAME TO audit_findings');
    const saved = writer.complete(result, { pages: auditor.getPageRecords() });
    expect(db.getAuditCount()).toBe(1);
    expect(db.getAudit(saved.auditId)).toMatchObject({ status: 'completed', pagesAudited: 12 });
    expect(db.listPages(saved.id).total).toBe(12);
  }, 60_000);
});

describe('a run whose process is gone', () => {
  const start = (db: AuditsDatabase, set: string) => {
    const writer = AuditWriter.begin(base, { db });
    db.getDb().exec(`UPDATE audits SET ${set} WHERE audit_id = '${writer.auditId}'`);
    return writer;
  };

  it('is marked interrupted when the database is next opened, and only then', () => {
    const { db, file } = open();
    const own = start(db, 'overall_score = 0');
    const dead = start(db, 'writer_pid = 2147483646');
    const elsewhere = start(db, "writer_host = 'another-machine'");
    const silent = start(db, "writer_host = 'another-machine', heartbeat_at = datetime('now', '-1 hour')");
    // From another tool or an older version: no writer to judge by
    const foreign = start(db, "writer_host = NULL, writer_pid = NULL, heartbeat_at = NULL");
    const again = AuditsDatabase.open(file);
    cleanups.push(() => again.close());
    const status = (writer: AuditWriter) => again.getAudit(writer.auditId)!.status;
    expect([own, dead, elsewhere, silent, foreign].map(status)).toEqual(['running', 'interrupted', 'running', 'interrupted', 'running']);
    // One that was only asleep takes its row back
    silent.flush();
    expect(status(silent)).toBe('running');
  });
});

describe('the CLI', () => {
  let bundleDir: string;
  let work: string;
  beforeAll(async () => {
    bundleDir = await bundleCli('seomator-writer-');
    work = mkdtempSync(join(tmpdir(), 'seomator-writer-'));
    writeFileSync(
      join(work, 'seomator.toml'),
      '[crawler]\nconcurrency = 2\nper_host_concurrency = 2\ndelay_ms = 0\nper_host_delay_ms = 0\n\n[external_links]\nenabled = false\n'
    );
  }, 60_000);
  afterAll(() => {
    for (const dir of [bundleDir, work]) if (dir) rmSync(dir, { recursive: true, force: true });
  });

  function audit(home: string, extra: string[] = []) {
    const child = spawn(
      process.execPath,
      [join(bundleDir, 'cli.js'), 'audit', base, '--crawl', '-m', String(PAGES), '--config', join(work, 'seomator.toml'), '--format', 'json', '-o', join(home, `${Math.random()}.json`), ...extra],
      { cwd: home, env: { ...process.env, NODE_OPTIONS: '', SEOMATOR_HOME: home, SEOMATOR_NO_UPDATE_CHECK: '1' }, stdio: 'ignore' }
    );
    return { child, ended: new Promise<number | null>((done) => child.on('close', done)) };
  }

  it('killed mid-crawl, leaves a sound database with the pages it had', async () => {
    delay = 400;
    const home = mkdtempSync(join(work, 'home-'));
    const { child, ended } = audit(home);
    const file = join(home, 'audits.db');
    // Watched from outside, on a connection of its own
    const pages = () => {
      try {
        const db = new Database(file, { readonly: true, fileMustExist: true });
        try {
          return db.prepare('SELECT COUNT(*) FROM audit_pages').pluck().get() as number;
        } finally {
          db.close();
        }
      } catch {
        return 0;
      }
    };
    await vi.waitFor(() => expect(pages()).toBeGreaterThan(2), { timeout: 30_000, interval: 50 });
    child.kill('SIGKILL');
    await ended;

    const db = AuditsDatabase.open(file);
    cleanups.push(() => db.close());
    expect(db.getDb().pragma('integrity_check', { simple: true })).toBe('ok');
    expect(db.getDb().pragma('foreign_key_check')).toEqual([]);
    const [audit_] = listAudits(db, { status: 'all' });
    expect(audit_).toMatchObject({ status: 'interrupted' });
    expect(audit_!.pagesAudited).toBeGreaterThan(2);
    expect(audit_!.pagesAudited).toBeLessThan(PAGES);
    const { total } = db.listPages(audit_!.id);
    expect(total).toBe(audit_!.pagesAudited);
    // Counts and rows agree: every scored page has one outcome per rule
    const counts = db.getResultCounts(audit_!.id);
    expect(counts.warn + counts.fail + counts.notMeasured).toBe(db.getAllResults(audit_!.id).length);
    for (const rule of getAuditDetail(db, audit_!.auditId)!.result.categoryResults.flatMap((c) => c.results)) {
      expect((rule as { totalPages?: number }).totalPages, rule.ruleId).toBe(total);
    }
  }, 60_000);

  it('runs two audits into one database at the same time, and --no-save writes nothing', async () => {
    const home = mkdtempSync(join(work, 'home-'));
    const codes = await Promise.all([audit(home).ended, audit(home).ended]);
    for (const code of codes) expect([0, 1]).toContain(code);
    const db = AuditsDatabase.open(join(home, 'audits.db'));
    cleanups.push(() => db.close());
    expect(db.getDb().pragma('integrity_check', { simple: true })).toBe('ok');
    const audits = listAudits(db, { status: 'all' });
    expect(audits.map((a) => [a.status, a.pagesAudited])).toEqual([['completed', PAGES], ['completed', PAGES]]);
    expect(audits[0]!.overallScore).toBe(audits[1]!.overallScore);
    expect(db.getResultCounts(audits[0]!.id)).toEqual(db.getResultCounts(audits[1]!.id));

    const empty = mkdtempSync(join(work, 'home-'));
    await audit(empty, ['--no-save']).ended;
    expect(() => new Database(join(empty, 'audits.db'), { fileMustExist: true })).toThrow();
  }, 90_000);
});
