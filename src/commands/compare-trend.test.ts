// `compare --trend` marks a change of scoring model.
//
// A new scoring model moves every score without the site changing. The
// two-run `compare` already says so; the history printed one line per audit
// with a ▲ or ▼ between them, so a model change read as the site getting
// better or worse.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCompare, type CompareOptions } from './compare.js';
import { saveAuditToDatabase } from '../storage/save-audit.js';
import { closeAuditsDatabase } from '../storage/index.js';
import { makeAuditResult, simpleSpec } from '../storage/audits-db/test-fixtures.js';
import type { AuditRunOptions } from '../types.js';

const URL = 'https://trend.test/';
const run = (scoringVersion?: number): AuditRunOptions => ({
  crawl: false,
  maxPages: 1,
  concurrency: 3,
  measureCwv: false,
  mobile: false,
  simulateInteraction: false,
  categories: [],
  timeout: 30000,
  ...(scoringVersion !== undefined && { scoringVersion }),
});
const TREND: CompareOptions = { json: false, trend: true, failOnRegression: false };

let home: string;
let previousHome: string | undefined;
let stdout: string[];

const plain = (text: string) => text.replace(/\x1b\[[0-9;]*m/g, '');

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'seomator-trend-'));
  previousHome = process.env['SEOMATOR_HOME'];
  process.env['SEOMATOR_HOME'] = home;
  stdout = [];
  vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
    stdout.push(plain(args.map(String).join(' ')));
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  closeAuditsDatabase();
  if (previousHome === undefined) delete process.env['SEOMATOR_HOME'];
  else process.env['SEOMATOR_HOME'] = previousHome;
  rmSync(home, { recursive: true, force: true });
  process.exitCode = undefined;
});

function save(score: number, scoringVersion?: number) {
  return saveAuditToDatabase(makeAuditResult(URL, simpleSpec(URL), score), {
    ...(scoringVersion === undefined ? {} : { run: run(scoringVersion) }),
  });
}

describe('compare --trend across a scoring model change', () => {
  it('prints a line naming both models where the model changes, with no delta across it', async () => {
    save(70, 4);
    save(72, 4);
    save(85, 5);
    save(84, 5);

    await runCompare('trend.test', TREND);

    const lines = stdout.join('\n').split('\n');
    const marker = lines.findIndex((line) => line.includes('scoring model 4 → 5'));
    expect(marker).toBeGreaterThan(-1);
    expect(lines[marker]).toContain('not comparable');
    // The marker sits between the last model-4 score and the first model-5 one
    expect(lines[marker - 1]).toMatch(/\s72\s/);
    expect(lines[marker + 1]).toMatch(/\s85\s/);
    // 72 → 85 is the model's doing: no ▲ +13 on that line
    expect(lines[marker + 1]).not.toContain('+13');
    // Within one model the delta is still shown
    expect(lines.find((line) => /\s84\s/.test(line))).toContain('-1');
    expect(lines.find((line) => /\s72\s/.test(line))).toContain('+2');
    expect(process.exitCode).toBe(0);
  });

  it('says "not recorded" for an audit stored without a model, rather than guessing one', async () => {
    save(70);
    save(85, 5);

    await runCompare('trend.test', TREND);

    expect(stdout.join('\n')).toContain('scoring model not recorded → 5');
  });

  it('prints no marker when every audit used one model', async () => {
    save(70, 5);
    save(75, 5);

    await runCompare('trend.test', TREND);

    expect(stdout.join('\n')).not.toContain('scoring model');
  });

  it('gives each point its model and lists the changes in JSON', async () => {
    save(70, 4);
    const second = save(85, 5);
    save(86, 5);

    await runCompare('trend.test', { ...TREND, json: true });

    const parsed = JSON.parse(stdout.join('\n'));
    expect(parsed.trend.map((p: { score: number; scoringVersion: number | null }) => [p.score, p.scoringVersion])).toEqual([
      [70, 4],
      [85, 5],
      [86, 5],
    ]);
    // The package version is still there
    expect(typeof parsed.trend[0].engineVersion).toBe('string');
    expect(parsed.scoringModelChanges).toEqual([
      { auditId: second.auditId, date: parsed.trend[1].date, previous: 4, current: 5 },
    ]);
  });

  it('keeps an unrecorded model as null in JSON', async () => {
    save(70);
    save(85, 5);

    await runCompare('trend.test', { ...TREND, json: true });

    const parsed = JSON.parse(stdout.join('\n'));
    expect(parsed.trend[0].scoringVersion).toBeNull();
    expect(parsed.scoringModelChanges).toEqual([
      expect.objectContaining({ previous: null, current: 5 }),
    ]);
  });

  it('lists no changes in JSON when every audit used one model', async () => {
    save(70, 5);
    save(75, 5);

    await runCompare('trend.test', { ...TREND, json: true });

    expect(JSON.parse(stdout.join('\n')).scoringModelChanges).toEqual([]);
  });
});
