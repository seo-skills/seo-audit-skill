// Regression: `audit` saved its run profile without the scoring model
// Found on 2026-10-15 while adding --staging
//
// `audit` built the `run` it stores by hand from CLI options, and left out the
// fields only the auditor knows: `scoringVersion`, the rule filters and now
// `staging`. Every CLI audit in the history database lacked `scoringVersion`,
// so `compare` read audits from two scoring models as like-for-like. The
// version exists so that an upgrade which moves scores — 5.0.0's weights,
// 6.0.0's caps — is reported as a model change and not failed as a regression
// by `--fail-on-regression`. For CLI audits it never was.
//
// Asserted on the row a finished run leaves, whichever way it was stored.
import { describe, it, expect, afterEach } from 'vitest';
import { auditorOptionsOf } from '../config/run-settings.js';
import { getDefaultConfig } from '../config/defaults.js';
import { AuditWriter } from '../storage/audit-writer.js';
import { saveAuditToDatabase } from '../storage/save-audit.js';
import { makeAuditResult, simpleSpec, tempDatabase } from '../storage/audits-db/test-fixtures.js';

const URL_ = 'https://run.test/';
const cli = { crawl: true, maxPages: 7, concurrency: 2, measureCwv: false, mobile: false, simulateInteraction: false, categories: [], timeout: 1000 };
const cleanups: Array<() => void> = [];
afterEach(() => cleanups.splice(0).forEach((cleanup) => cleanup()));

describe('the run audit stores', () => {
  it("adds the CLI's fields to the auditor's own record", () => {
    const { db, cleanup } = tempDatabase();
    cleanups.push(cleanup);
    const result = makeAuditResult(URL_, simpleSpec(URL_));
    result.run = { ...cli, maxPages: 1, scoringVersion: 11, staging: true, enableRules: ['core-*'] };
    const whole = saveAuditToDatabase(result, { db, run: cli });
    const written = AuditWriter.begin(URL_, { db, run: cli }).complete(result);
    for (const { auditId } of [whole, written]) {
      expect(db.getAudit(auditId)!.run).toEqual({ ...cli, scoringVersion: 11, staging: true, enableRules: ['core-*'] });
    }
  });

  it('passes --staging to the auditor', () => {
    expect(auditorOptionsOf({ config: getDefaultConfig(), flags: { staging: true } }).staging).toBe(true);
  });
});
