/** The menu's numbers: counted once for an audit that is over, each time for one that is still growing */
import { afterEach, expect, it, vi } from 'vitest';
import { saveAuditToDatabase } from '../storage/save-audit.js';
import { makeAuditResult, tempDatabase } from '../storage/audits-db/test-fixtures.js';
import { getMenuCounts } from './menu-counts.js';
import '../rules/loader.js';

const SITE = 'https://x.test/';
const cleanups: Array<() => void> = [];
afterEach(() => {
  vi.restoreAllMocks();
  while (cleanups.length) cleanups.pop()!();
});

function stored() {
  const { db, cleanup } = tempDatabase();
  cleanups.push(cleanup);
  const outcomes = [SITE, `${SITE}a`].map((pageUrl) => ({ pageUrl, status: 'fail' as const }));
  const { auditId, id } = saveAuditToDatabase(makeAuditResult(SITE, { core: { 'core-title-present': outcomes } }), { db });
  const status = (value: string) => db.getDb().prepare('UPDATE audits SET status = ?, writer_pid = ? WHERE id = ?').run(value, process.pid, id);
  return { db, auditId, status, reads: vi.spyOn(db, 'getRuleSummaries') };
}

it('counts an audit that is completed once', () => {
  const { db, auditId, reads } = stored();
  const first = getMenuCounts(db, auditId);
  expect(first).toMatchObject({ auditId, fixes: 1 });
  expect(getMenuCounts(db, auditId)).toEqual(first);
  expect(reads).toHaveBeenCalledTimes(1);
});

it('counts one that is running each time, and once more when it is over', () => {
  const { db, auditId, status } = stored();
  const issue = (affected: 0 | 2) => db.getDb().prepare('UPDATE audit_rules SET fail_pages = ?, pass_pages = ?').run(affected, 2 - affected);
  status('running');
  issue(0);
  expect(getMenuCounts(db, auditId)!.fixes).toBe(0);
  issue(2);
  expect(getMenuCounts(db, auditId)!.fixes).toBe(1);
  issue(0);
  status('completed');
  expect(getMenuCounts(db, auditId)!.fixes).toBe(0);
});

it('has nothing of an audit that was deleted since', () => {
  const { db, auditId } = stored();
  expect(getMenuCounts(db, auditId)).not.toBeNull();
  db.deleteAudit(auditId);
  expect(getMenuCounts(db, auditId)).toBeNull();
});
