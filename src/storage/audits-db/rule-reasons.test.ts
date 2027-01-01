/** Why a check took no reading: read in the order the findings are stored, which on a crawl of 10,000 pages is a tenth of the time */
import { afterEach, expect, it, vi } from 'vitest';
import { saveAuditToDatabase } from '../save-audit.js';
import { makeAuditResult, tempDatabase } from './test-fixtures.js';

const SITE = 'https://x.test/';
const cleanups: Array<() => void> = [];
afterEach(() => {
  vi.restoreAllMocks();
  while (cleanups.length) cleanups.pop()!();
});

function stored() {
  const { db, cleanup } = tempDatabase();
  cleanups.push(cleanup);
  const pages = (status: 'not-measured' | 'pass') => [SITE, `${SITE}a`, `${SITE}b`].map((pageUrl) => ({ pageUrl, status }));
  const save = () =>
    saveAuditToDatabase(makeAuditResult(SITE, { core: { 'core-title-present': pages('not-measured'), 'core-title-length': pages('not-measured'), 'core-h1-present': pages('pass') } }), { db }).id;
  const [id, other] = [save(), save()];
  const raw = db.getDb();
  const reason = (audit: number, rule: string, page: string, value: string | null) =>
    raw
      .prepare(
        `UPDATE audit_findings SET reason = ? WHERE rule_ref = (SELECT id FROM audit_rules WHERE audit_id = ? AND rule_id = ?)
           AND page_id = (SELECT id FROM audit_pages WHERE audit_id = ? AND url = ?)`
      )
      .run(value, audit, rule, audit, page).changes;
  const reasons = () => Object.fromEntries(db.getRuleSummaries(id).map((rule) => [rule.ruleId, rule.reason]));
  return { db, raw, id, other, reason, reasons };
}

it('is the last by name where the pages differ, null where none is stored, and never of another audit', () => {
  const { id, other, reason, reasons } = stored();
  for (const page of [SITE, `${SITE}a`, `${SITE}b`]) reason(id, 'core-title-length', page, null);
  expect(reason(id, 'core-title-present', SITE, 'could-not-verify')).toBe(1);
  reason(id, 'core-title-present', `${SITE}a`, 'not-applicable');
  reason(id, 'core-title-present', `${SITE}b`, null);
  reason(other, 'core-title-present', SITE, 'timeout');
  expect(reasons()).toEqual({ 'core-title-present': 'not-applicable', 'core-title-length': null, 'core-h1-present': null });
});

it('is read once for an audit that is completed, and each time while it runs', () => {
  const { raw, id, reason, reasons } = stored();
  const all = (value: string) => [SITE, `${SITE}a`, `${SITE}b`].forEach((page) => reason(id, 'core-title-present', page, value));
  raw.prepare("UPDATE audits SET status = 'running' WHERE id = ?").run(id);
  all('needs-render');
  expect(reasons()['core-title-present']).toBe('needs-render');
  all('not-applicable');
  expect(reasons()['core-title-present']).toBe('not-applicable');
  raw.prepare("UPDATE audits SET status = 'completed' WHERE id = ?").run(id);
  reasons();
  const asked = vi.spyOn(raw, 'prepare');
  expect(reasons()['core-title-present']).toBe('not-applicable');
  expect(asked.mock.calls.filter(([sql]) => sql.includes("'not-measured'"))).toEqual([]);
});
