// `compare` and `compare --trend` put no colour on a change between crawls of very different size, and says against how many pages it is
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import chalk from 'chalk';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCompare } from './compare.js';
import { closeAuditsDatabase, getAuditsDatabase } from '../storage/index.js';
import { saveAuditToDatabase } from '../storage/save-audit.js';
import { makeAuditResult, simpleSpec } from '../storage/audits-db/test-fixtures.js';
import type { AuditRunOptions } from '../types.js';

const SITE = 'https://trend.test/';
const run: AuditRunOptions = { crawl: true, maxPages: 50, concurrency: 3, measureCwv: false, mobile: false, simulateInteraction: false, categories: [], timeout: 30_000 };
const before = { home: process.env['SEOMATOR_HOME'], level: chalk.level };
let lines: string[];
beforeEach(() => {
  process.env['SEOMATOR_HOME'] = mkdtempSync(join(tmpdir(), 'seomator-trend-'));
  chalk.level = 1;
  lines = [];
  vi.spyOn(console, 'log').mockImplementation((line = '') => void lines.push(String(line)));
});
afterEach(() => {
  vi.restoreAllMocks();
  closeAuditsDatabase();
  chalk.level = before.level;
  if (before.home === undefined) delete process.env['SEOMATOR_HOME'];
  else process.env['SEOMATOR_HOME'] = before.home;
});

function audited(day: number, score: number, pages: number, status: 'pass' | 'fail' = 'pass') {
  const { auditId } = saveAuditToDatabase(makeAuditResult(SITE, simpleSpec(SITE, status), score), { run });
  getAuditsDatabase().getDb().prepare('UPDATE audits SET started_at = ?, pages_audited = ? WHERE audit_id = ?').run(`2026-12-0${day}T10:00:00.000Z`, pages, auditId);
}

it('has a colour between crawls alike in size, and none when either read far less', async () => {
  audited(1, 80, 1);
  audited(2, 84, 40);
  audited(3, 86, 41);
  audited(4, 83, 1);
  await runCompare('trend.test', { json: false, trend: true, failOnRegression: false });
  const [, grown, alike, shrunk] = lines.filter((line) => line.includes('crawl, '));
  expect(grown).toContain(chalk.dim('▲ +4, against a crawl of 1 page'));
  expect(alike).toContain(chalk.green('+2'));
  expect(alike).not.toContain('against a crawl');
  expect(shrunk).toContain(chalk.dim('▼ -3, against a crawl of 41 pages'));
});

it('says the same of the two audits it compares, and keeps the numbers', async () => {
  audited(1, 80, 40, 'fail');
  audited(2, 84, 41);
  const compare = () => runCompare('trend.test', { json: false, trend: false, failOnRegression: false });
  const overall = () => lines.filter((line) => line.includes('Overall')).at(-1);
  await compare();
  expect(overall()).toBe(`  Overall  80 → 84  ${chalk.green('▲')} ${chalk.green('+4')}`);
  expect(lines.join('\n')).toContain(chalk.green('+100'));
  audited(3, 87, 1, 'fail');
  await compare();
  expect(overall()).toBe(`  Overall  84 → 87  ${chalk.dim('▲ +3, against a crawl of 41 pages')}`);
  expect(lines.join('\n')).toContain(chalk.dim('-100'));
});

it('says of another page limit only that, where both read as many pages', async () => {
  audited(1, 80, 40);
  audited(2, 80, 40);
  getAuditsDatabase().getDb().prepare("UPDATE audits SET run_json = json_set(run_json, '$.maxPages', 900) WHERE started_at LIKE '2026-12-02%'").run();
  const compare = () => runCompare('trend.test', { json: false, trend: false, failOnRegression: false });
  await compare();
  expect(lines.join('\n')).toContain('These audits ran with different settings:');
  expect(lines.join('\n')).toContain('page limit: 50 → 900');
  getAuditsDatabase().getDb().prepare("UPDATE audits SET pages_audited = 44 WHERE started_at LIKE '2026-12-02%'").run();
  lines = [];
  await compare();
  expect(lines.join('\n')).toContain('These audits covered different amounts of the site:');
});
