/**
 * `db migrate` moves old JSON reports into the audits database and leaves
 * stored crawls alone: `analyze` reads `.seomator/crawls/`, and a migration
 * that renamed that directory made every stored crawl unreachable.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { closeAuditsDatabase, getAuditsDatabase } from '../audits-db/index.js';
import { getMigrationStatus, migrateJsonToSqlite } from './json-to-sqlite.js';

let home: string;
let work: string;
let previousHome: string | undefined;

function writeReport(id: string): void {
  const dir = join(work, '.seomator', 'reports');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, `${id}.json`),
    JSON.stringify({
      id,
      crawlId: '',
      url: 'https://example.test/',
      project: 'example.test',
      timestamp: '2026-01-01T00:00:00.000Z',
      config: {},
      overallScore: 71,
      stats: { totalRules: 2, passed: 1, warnings: 0, failed: 1 },
      categoryResults: [
        {
          categoryId: 'core',
          score: 50,
          passCount: 1,
          warnCount: 0,
          failCount: 1,
          results: [
            { ruleId: 'core-title-present', status: 'pass', score: 100, message: 'ok' },
            { ruleId: 'core-h1-present', status: 'fail', score: 0, message: 'no h1' },
          ],
        },
      ],
    })
  );
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'seomator-mig-home-'));
  work = mkdtempSync(join(tmpdir(), 'seomator-mig-work-'));
  previousHome = process.env['SEOMATOR_HOME'];
  process.env['SEOMATOR_HOME'] = home;
});

afterEach(() => {
  closeAuditsDatabase();
  if (previousHome === undefined) delete process.env['SEOMATOR_HOME'];
  else process.env['SEOMATOR_HOME'] = previousHome;
  rmSync(home, { recursive: true, force: true });
  rmSync(work, { recursive: true, force: true });
});

describe('db migrate', () => {
  it('moves a report into the database, readable with its counts, and skips it the next time', () => {
    writeReport('2026-01-01-aaaaaa');
    expect(migrateJsonToSqlite(work)).toEqual({ reportsMigrated: 1, reportsSkipped: 0, reportErrors: [], backupCreated: false });

    const db = getAuditsDatabase();
    const audit = db.getAudit('2026-01-01-aaaaaa')!;
    expect(audit).toMatchObject({ status: 'completed', overallScore: 71, failedCount: 1 });
    expect(db.getResultCounts(audit.id)).toMatchObject({ pass: 1, fail: 1, total: 2 });
    expect(existsSync(join(work, '.seomator', 'reports', '2026-01-01-aaaaaa.json'))).toBe(true);

    expect(migrateJsonToSqlite(work)).toMatchObject({ reportsMigrated: 0, reportsSkipped: 1, reportErrors: [] });
  });

  it('archives the reports only when asked', () => {
    writeReport('2026-01-01-bbbbbb');
    expect(migrateJsonToSqlite(work, { backup: true }).backupCreated).toBe(true);
    expect(existsSync(join(work, '.seomator', 'reports.bak'))).toBe(true);
    expect(existsSync(join(work, '.seomator', 'reports'))).toBe(false);
  });

  it('never moves, copies or asks about stored crawls', () => {
    const crawls = join(work, '.seomator', 'crawls');
    mkdirSync(crawls, { recursive: true });
    writeFileSync(join(crawls, 'c1.json'), '{}');
    writeReport('2026-01-01-cccccc');

    migrateJsonToSqlite(work, { backup: true });
    expect(existsSync(join(crawls, 'c1.json'))).toBe(true);
    expect(existsSync(join(home, 'projects'))).toBe(false);
    expect(getMigrationStatus(work).needsMigration).toBe(false);
  });
});
