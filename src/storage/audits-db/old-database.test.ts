/**
 * An audits.db written by the published 8.1.0 opens with this version: its
 * history, reports and comparisons read as 8.1.0 itself read them, and it can
 * be compared with a new audit. `fixtures/` holds that file and what 8.1.0's
 * `report --format json` and `compare --json` printed for it.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync, rmSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import '../../rules/loader.js';
import { AuditsDatabase } from './index.js';
import { diffRuleSummaries, diffRules, type RuleChange } from './rule-diff.js';
import { compareStored } from '../../dashboard/comparison.js';
import { getAuditDetail, getRulePages, listAudits } from '../../dashboard/queries.js';
import type { RuleSummary } from '../../dashboard/contract.js';
import { saveAuditToDatabase } from '../save-audit.js';
import { makeAuditResult } from './test-fixtures.js';

const expected = JSON.parse(readFileSync(new URL('./fixtures/audits-8.1.0.expected.json', import.meta.url), 'utf8'));
const packed = readFileSync(new URL('./fixtures/audits-8.1.0.db.gz', import.meta.url));
const SITE = 'http://127.0.0.1:8851/';

let dir: string;
let db: AuditsDatabase;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'seomator-old-db-'));
  writeFileSync(join(dir, 'audits.db'), gunzipSync(packed));
  db = AuditsDatabase.open(join(dir, 'audits.db'));
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const oldRows = () => db.getDb().prepare('SELECT * FROM audit_results ORDER BY id').all();
const pick = (changes: RuleChange[]) => changes.map((c) => [c.ruleId, c.from, c.to, c.affectedPages, c.totalPages]);

describe('an audits.db from 8.1.0', () => {
  it('lists its audits', () => {
    expect(listAudits(db).map((a) => [a.auditId, a.overallScore, a.pagesAudited, a.status, a.engineVersion])).toEqual([
      ['2026-12-25-43351b', 89, 4, 'completed', '8.1.0'],
      ['2026-12-25-03ebe3', 89, 3, 'completed', '8.1.0'],
    ]);
  });

  it.each(expected.audits as Array<Record<string, any>>)('reports $auditId as 8.1.0 did', (audit) => {
    const { result } = getAuditDetail(db, audit.auditId)!;
    expect(result.overallScore).toBe(audit.overallScore);
    expect(result.crawledPages).toBe(audit.crawledPages);
    expect(result.coverage!.pages).toEqual(audit.pages);
    expect(result.warnings).toBeUndefined();
    const byId = new Map(result.categoryResults.map((c) => [c.categoryId, c]));
    for (const [id, score, pass, warn, fail, notMeasured] of audit.categories) {
      expect(byId.get(id), id).toMatchObject({ score, passCount: pass, warnCount: warn, failCount: fail, notMeasuredCount: notMeasured });
    }
    const rules = Object.fromEntries(
      result.categoryResults
        .flatMap((c) => c.results as RuleSummary[])
        .map((r) => [r.ruleId, [r.status, r.totalPages, r.measuredPages, r.affectedPages, r.failedPages]])
    );
    expect(rules).toEqual(audit.rules);
  });

  it('has no page facts, robots.txt or sitemap for them, and says so with null', () => {
    const { id } = db.getAudit('2026-12-25-43351b')!;
    expect(db.getSiteFiles(id)).toBeNull();
    expect(db.listPages(id)).toEqual({ total: 0, pages: [] });
    expect(db.getPageByUrl(id, SITE)).toBeNull();
  });

  it('gives every page of a rule, passes with their own message', () => {
    const answer = getRulePages(db, '2026-12-25-43351b', 'core-title-present')!;
    expect(answer.total).toBe(4);
    expect(answer.pages.every((page) => page.status === 'pass' && page.message !== '')).toBe(true);
  });

  it('compares two old audits as 8.1.0 did, from summaries or from rows', () => {
    const [current, previous] = listAudits(db);
    const { rules, scoreDelta } = compareStored(db, current!.auditId)!;
    expect(scoreDelta).toBe(expected.compare.scoreDelta);
    expect({ regressed: pick(rules.regressed), improved: pick(rules.improved), added: pick(rules.added), removed: pick(rules.removed) }).toEqual({
      regressed: expected.compare.regressed,
      improved: expected.compare.improved,
      added: expected.compare.added,
      removed: expected.compare.removed,
    });
    expect(diffRuleSummaries(db.getRuleSummaries(previous!.id), db.getRuleSummaries(current!.id))).toEqual(
      diffRules(db.getAllResults(previous!.id), db.getAllResults(current!.id))
    );
  });

  it('compares with a new audit of the site, page by page too, and leaves the old rows alone', () => {
    const before = oldRows();
    const saved = saveAuditToDatabase(
      makeAuditResult(SITE, {
        core: {
          'core-title-present': [
            { pageUrl: SITE, status: 'fail', message: 'no title' },
            { pageUrl: `${SITE}p/1`, status: 'pass' },
            { pageUrl: `${SITE}new`, status: 'fail' },
          ],
        },
        social: { 'social-og-title': [{ pageUrl: SITE, status: 'pass' }, { pageUrl: `${SITE}p/1`, status: 'fail' }] },
      }),
      { db }
    );
    expect(saved.previousAuditId).toBe('2026-12-25-43351b');
    const { rules } = compareStored(db, saved.auditId)!;
    expect(rules.regressed.map((c) => c.ruleId)).toContain('core-title-present');

    const old = db.getAudit('2026-12-25-43351b')!;
    const changes = Object.fromEntries(db.getRulePageChanges(saved.id, old.id).map((c) => [c.ruleId, c]));
    expect(changes['core-title-present']).toMatchObject({ affected: 2, previouslyAffected: 0, appeared: 1, onNewPages: 1, fixed: 0 });
    expect(db.getPageFactChanges(saved.id, old.id)).toEqual([]);
    expect(db.getPageMetricChanges(saved.id, old.id)).toEqual([]);
    expect(db.listPages(old.id)).toEqual({ total: 0, pages: [] });
    expect(oldRows()).toEqual(before);
  });
});
