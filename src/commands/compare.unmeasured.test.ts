/** A category that one of two audits took no reading in did not fall to 0: every place that compares two audits says so */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compareStored } from '../dashboard/comparison.js';
import { storedComparison } from '../mcp/stored-comparison.js';
import { closeAuditsDatabase, getAuditsDatabase } from '../storage/index.js';
import { makeAuditResult, type RuleSpec } from '../storage/audits-db/test-fixtures.js';
import { saveAuditToDatabase } from '../storage/save-audit.js';
import type { RuleStatus } from '../types.js';
import { runCompare } from './compare.js';

const URL_ = 'https://shop.test/';
let home: string;
let previousHome: string | undefined;
beforeEach(() => {
  previousHome = process.env['SEOMATOR_HOME'];
  process.env['SEOMATOR_HOME'] = home = mkdtempSync(join(tmpdir(), 'seomator-compare-unmeasured-'));
});
afterEach(() => {
  closeAuditsDatabase();
  if (previousHome === undefined) delete process.env['SEOMATOR_HOME'];
  else process.env['SEOMATOR_HOME'] = previousHome;
  rmSync(home, { recursive: true, force: true });
});

const row = (status: RuleStatus) => [{ pageUrl: URL_, status, ...(status === 'not-measured' && { weight: 0 }) }];
const save = (legal: RuleStatus, core: RuleStatus, social: RuleStatus, images: RuleStatus): string => {
  const spec: RuleSpec = { core: { 'core-title-present': row(core) }, legal: { 'legal-cookie-consent': row(legal) }, social: { 'social-og-title': row(social) }, images: { 'images-alt-length': row(images) } };
  return saveAuditToDatabase(makeAuditResult(URL_, spec), { db: getAuditsDatabase() }).auditId;
};

async function printed(from: string, to: string, json: boolean): Promise<string> {
  const lines: string[] = [];
  const spies = (['log', 'error'] as const).map((name) => vi.spyOn(console, name).mockImplementation((...args) => void lines.push(args.join(' '))));
  await runCompare(undefined, { json, trend: false, failOnRegression: false, from, to });
  spies.forEach((spy) => spy.mockRestore());
  process.exitCode = undefined;
  return lines.join('\n').replace(/\u001b\[[\d;]*m/g, '');
}

it('is not measured in the terminal, in JSON and for an agent, and the numbers keep their fields', async () => {
  const before = save('pass', 'pass', 'not-measured', 'pass');
  const after = save('not-measured', 'fail', 'fail', 'warn');
  const line = (text: string, name: string) => text.split('\n').find((one) => one.includes(name))?.replace(/[│\s]+/g, ' ').trim();

  const text = await printed(before, after, false);
  expect(line(text, 'Legal Compliance')).toBe('Legal Compliance 100 not measured -');
  expect(line(text, 'Core')).toMatch(/ 100 0 -100$/);
  expect(line(text, 'Images')).toMatch(/ 100 50 -50$/);
  // It did not move, so it stands below every category that did
  expect(text.indexOf('Legal Compliance')).toBeGreaterThan(text.indexOf('Images'));
  // 0 in both, and only one of them is a score
  expect(line(text, 'Social')).toMatch(/ not measured 0 -$/);

  const comparison = compareStored(getAuditsDatabase(), after, before)!;
  const legal = comparison.categoryDeltas.find(({ categoryId }) => categoryId === 'legal');
  expect(legal).toMatchObject({ previousScore: 100, currentScore: 0, delta: -100, measured: { previous: true, current: false } });
  expect(comparison.categoryDeltas.find(({ categoryId }) => categoryId === 'core')).toMatchObject({ delta: -100, measured: { previous: true, current: true } });
  expect(JSON.parse(await printed(before, after, true)).categoryDeltas).toEqual(comparison.categoryDeltas);
  expect(storedComparison(getAuditsDatabase(), comparison, {})).toMatchObject({ categoryDeltas: comparison.categoryDeltas });
});
