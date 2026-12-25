/**
 * `db migrate` copies old JSON reports into the audits database, with an
 * issue row for each rule that did not pass.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { closeAuditsDatabase, getAuditsDatabase } from '../audits-db/index.js';
import { migrateJsonToSqlite } from './json-to-sqlite.js';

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
    expect(migrateJsonToSqlite(work)).toMatchObject({ reportsMigrated: 1, reportsSkipped: 0, reportErrors: [], backupCreated: false });

    const db = getAuditsDatabase();
    const audit = db.getAudit('2026-01-01-aaaaaa')!;
    expect(audit).toMatchObject({ status: 'completed', overallScore: 71, failedCount: 1 });
    expect(db.getResultCounts(audit.id)).toMatchObject({ pass: 1, fail: 1, total: 2 });
    expect(db.getIssues(audit.id)).toMatchObject([{ ruleId: 'core-h1-present', severity: 'critical', affectedPages: ['https://example.test/'] }]);
    expect(existsSync(join(work, '.seomator', 'reports', '2026-01-01-aaaaaa.json'))).toBe(true);

    expect(migrateJsonToSqlite(work)).toMatchObject({ reportsMigrated: 0, reportsSkipped: 1, reportErrors: [] });
  });

  it('archives the reports only when asked', () => {
    writeReport('2026-01-01-bbbbbb');
    expect(migrateJsonToSqlite(work, { backup: true }).backupCreated).toBe(true);
    expect(existsSync(join(work, '.seomator', 'reports.bak'))).toBe(true);
    expect(existsSync(join(work, '.seomator', 'reports'))).toBe(false);
  });
});
