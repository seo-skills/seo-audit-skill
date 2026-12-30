import { describe, it, expect, afterEach } from 'vitest';
import { saveAuditToDatabase } from '../storage/save-audit.js';
import { makeAuditResult, simpleSpec, tempDatabase } from '../storage/audits-db/test-fixtures.js';
import { compareStored } from './comparison.js';
import { countAudits, getAuditDetail, getTrend, listAudits, listDomains } from './queries.js';
import type { RuleSummary } from './contract.js';
import type { AuditRunOptions } from '../types.js';

describe('dashboard queries', () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length) cleanups.pop()!();
  });

  function open() {
    const t = tempDatabase();
    cleanups.push(t.cleanup);
    return t.db;
  }

  it('getAuditDetail matches the live result category by category and rule by rule', () => {
    const db = open();
    const live = makeAuditResult('https://parity.test/', {
      core: {
        'core-title': [
          { pageUrl: 'https://parity.test/', status: 'pass' },
          { pageUrl: 'https://parity.test/a', status: 'fail' },
        ],
        'core-h1': [
          { pageUrl: 'https://parity.test/', status: 'warn', weight: 0 },
          { pageUrl: 'https://parity.test/a', status: 'warn', weight: 0 },
        ],
      },
      perf: {
        'perf-ttfb': [
          { pageUrl: 'https://parity.test/', status: 'warn' },
          { pageUrl: 'https://parity.test/a', status: 'pass' },
        ],
      },
    });
    const saved = saveAuditToDatabase(live, { db, source: 'cli' });

    const detail = getAuditDetail(db, saved.auditId)!;
    expect(detail).not.toBeNull();
    expect(detail.audit.source).toBe('cli');
    expect(detail.result.url).toBe(live.url);
    expect(detail.result.overallScore).toBe(live.overallScore);
    expect(detail.result.crawledPages).toBe(2);
    // Definition order: core before perf
    expect(detail.result.categoryResults.map((c) => c.categoryId)).toEqual(['core', 'perf']);

    for (const liveCategory of live.categoryResults) {
      const stored = detail.result.categoryResults.find((c) => c.categoryId === liveCategory.categoryId)!;
      expect(stored.score).toBe(liveCategory.score);
      expect(stored.passCount).toBe(liveCategory.passCount);
      expect(stored.warnCount).toBe(liveCategory.warnCount);
      expect(stored.failCount).toBe(liveCategory.failCount);
      expect(stored.notMeasuredCount).toBe(liveCategory.notMeasuredCount);

      // One entry per rule, carrying the worst status of that rule live
      const liveRules = new Set(liveCategory.results.map((r) => r.ruleId));
      expect(new Set(stored.results.map((r) => r.ruleId))).toEqual(liveRules);
    }

    const rules = Object.fromEntries(
      detail.result.categoryResults.flatMap((c) => c.results as RuleSummary[]).map((r) => [r.ruleId, r])
    );
    expect(rules['core-title']!.status).toBe('fail');
    expect(rules['core-title']!.affectedPages).toBe(1);
    expect(rules['core-title']).toMatchObject({ failedPages: 1, warnedPages: 0 });
    expect(rules['perf-ttfb']).toMatchObject({ failedPages: 0 });
    expect(rules['perf-ttfb']!.warnedPages).toBe(rules['perf-ttfb']!.affectedPages);
    expect(rules['core-title']!.totalPages).toBe(2);
    expect(rules['core-h1']!.notMeasured).toBe(true);
    expect(rules['core-h1']!.weight).toBe(0);
    expect(rules['perf-ttfb']!.status).toBe('warn');
    expect(detail.ruleMetadata['core-title']!.name).toBeTruthy();
  });

  it('returns null for an unknown audit', () => {
    const db = open();
    expect(getAuditDetail(db, 'nope')).toBeNull();
  });

  it('takes two ports of one host for two sites, in the list, the trend and what is compared', () => {
    const db = open();
    const shop = 'http://127.0.0.1:3000/';
    const blog = 'http://127.0.0.1:4000/';
    const first = saveAuditToDatabase(makeAuditResult(shop, simpleSpec(shop), 90), { db });
    const other = saveAuditToDatabase(makeAuditResult(blog, simpleSpec(blog, 'fail'), 40), { db });
    const second = saveAuditToDatabase(makeAuditResult(shop, simpleSpec(shop), 92), { db });

    expect(listDomains(db).map((site) => [site.domain, site.auditCount, site.scoreDelta])).toEqual([['127.0.0.1:3000', 2, 2], ['127.0.0.1:4000', 1, null]]);
    expect(getTrend(db, '127.0.0.1:3000').map((point) => point.score)).toEqual([90, 92]);
    expect(compareStored(db, second.auditId)?.previous.auditId).toBe(first.auditId);
    expect(compareStored(db, other.auditId)).toBeNull();
  });

  it('listDomains reports the latest audit, its movement and a sparkline per domain', () => {
    const db = open();
    const a = 'https://alpha.test/';
    const b = 'https://beta.test/';
    saveAuditToDatabase(makeAuditResult(a, simpleSpec(a, 'fail'), 40), { db });
    saveAuditToDatabase(makeAuditResult(a, simpleSpec(a, 'pass'), 70), { db });
    saveAuditToDatabase(makeAuditResult(a, simpleSpec(a, 'fail'), 60), { db });
    saveAuditToDatabase(makeAuditResult(b, simpleSpec(b), 95), { db });

    const domains = listDomains(db);
    expect(domains.map((d) => d.domain)).toEqual(['beta.test', 'alpha.test']);

    const alpha = domains[1]!;
    expect(alpha.auditCount).toBe(3);
    expect(alpha.latest.overallScore).toBe(60);
    expect(alpha.scoreDelta).toBe(-10);
    expect(alpha.regressedRules).toBe(1);
    expect(alpha.improvedRules).toBe(0);
    expect(alpha.sparkline).toEqual([40, 70, 60]);

    const beta = domains[0]!;
    expect(beta.auditCount).toBe(1);
    expect(beta.scoreDelta).toBeNull();
    expect(beta.regressedRules).toBeNull();
    expect(beta.sparkline).toEqual([95]);

    expect(getTrend(db, 'alpha.test').map((p) => p.score)).toEqual([40, 70, 60]);
    expect(getTrend(db, 'alpha.test').every((p) => p.pagesAudited === 1)).toBe(true);
  });

  it('counts the pages of an audit that is still running', () => {
    const db = open();
    const { auditId } = saveAuditToDatabase(makeAuditResult('https://live.test/', simpleSpec('https://live.test/')), { db });
    // As a crawl leaves it until its end: the pages stored, the count not yet
    db.getDb().prepare("UPDATE audits SET status = 'running', pages_audited = 0 WHERE audit_id = ?").run(auditId);
    const pages = db.getDb().prepare('SELECT COUNT(*) FROM audit_pages').pluck().get() as number;
    expect(pages).toBeGreaterThan(0);
    expect(listAudits(db, { status: 'all' })[0]!.pagesAudited).toBe(pages);
    expect(countAudits(db)).toBe(1);
    expect(countAudits(db, 'other.test')).toBe(0);
  });

  it('compareStored diffs against the previous run or a named one', () => {
    const db = open();
    const url = 'https://cs.test/';
    const first = saveAuditToDatabase(makeAuditResult(url, simpleSpec(url, 'pass'), 90), { db });
    const second = saveAuditToDatabase(makeAuditResult(url, simpleSpec(url, 'fail'), 50), { db });
    const third = saveAuditToDatabase(makeAuditResult(url, simpleSpec(url, 'warn'), 70), { db });

    const vsPrevious = compareStored(db, third.auditId)!;
    expect(vsPrevious.previous.auditId).toBe(second.auditId);
    expect(vsPrevious.scoreDelta).toBe(20);
    expect(vsPrevious.rules.improved.map((c) => c.ruleId)).toEqual(['core-title']);

    const vsFirst = compareStored(db, third.auditId, first.auditId)!;
    expect(vsFirst.previous.auditId).toBe(first.auditId);
    expect(vsFirst.rules.regressed.map((c) => [c.ruleId, c.from, c.to])).toEqual([['core-title', 'pass', 'warn']]);

    expect(compareStored(db, first.auditId)).toBeNull();
    expect(db.getStats().comparisons).toBe(2); // only the saves recorded rows
  });

  it('says which scoring model scored each audit, on the trend and the comparison', () => {
    const db = open();
    const url = 'https://model.test/';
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
    const legacy = saveAuditToDatabase(makeAuditResult(url, simpleSpec(url), 60), { db });
    const four = saveAuditToDatabase(makeAuditResult(url, simpleSpec(url), 70), { db, run: run(4) });
    const five = saveAuditToDatabase(makeAuditResult(url, simpleSpec(url), 90), { db, run: run(5) });
    const fiveAgain = saveAuditToDatabase(makeAuditResult(url, simpleSpec(url), 88), { db, run: run(5) });

    expect(getTrend(db, 'model.test').map((p) => p.scoringVersion)).toEqual([null, 4, 5, 5]);

    const acrossModels = compareStored(db, five.auditId, four.auditId)!;
    expect(acrossModels.scoringVersions).toEqual({ previous: 4, current: 5 });
    expect(acrossModels.scoringModelChanged).toBe(true);

    const sameModel = compareStored(db, fiveAgain.auditId)!;
    expect(sameModel.scoringVersions).toEqual({ previous: 5, current: 5 });
    expect(sameModel.scoringModelChanged).toBe(false);

    // An audit that recorded no model is not given one, and is not taken to match
    const againstLegacy = compareStored(db, four.auditId, legacy.auditId)!;
    expect(againstLegacy.scoringVersions).toEqual({ previous: null, current: 4 });
    expect(againstLegacy.scoringModelChanged).toBe(true);
  });

  it('listDomains says when the latest score change crosses a change of scoring model', () => {
    const db = open();
    const run = (scoringVersion: number): AuditRunOptions => ({
      crawl: false,
      maxPages: 1,
      concurrency: 3,
      measureCwv: false,
      mobile: false,
      simulateInteraction: false,
      categories: [],
      timeout: 30000,
      scoringVersion,
    });
    const save = (url: string, score: number, model?: number) =>
      saveAuditToDatabase(makeAuditResult(url, simpleSpec(url), score), { db, ...(model !== undefined && { run: run(model) }) });

    save('https://across.test/', 70, 4);
    save('https://across.test/', 85, 5);
    save('https://legacy.test/', 80);
    save('https://legacy.test/', 77, 4);
    save('https://same.test/', 66, 5);
    save('https://same.test/', 70, 5);
    save('https://single.test/', 90, 5);

    const site = (domain: string) => listDomains(db).find((d) => d.domain === domain)!;

    expect(site('across.test')).toMatchObject({
      scoreDelta: 15,
      scoringVersions: { previous: 4, current: 5 },
      scoringModelChanged: true,
    });
    // An audit that recorded no model is not given one, and is not taken to match
    expect(site('legacy.test')).toMatchObject({
      scoreDelta: -3,
      scoringVersions: { previous: null, current: 4 },
      scoringModelChanged: true,
    });
    expect(site('same.test')).toMatchObject({
      scoreDelta: 4,
      scoringVersions: { previous: 5, current: 5 },
      scoringModelChanged: false,
    });
    expect(site('single.test')).toMatchObject({ scoreDelta: null, scoringVersions: null, scoringModelChanged: false });
  });
});
