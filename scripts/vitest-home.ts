/**
 * Every test file gets a data directory of its own.
 *
 * A test that stores an audit without naming a database wrote it to the
 * developer's `~/.seomator`: `audit-session.test.ts` left three interrupted
 * audits of session.test there on every run of the suite.
 */
import { afterAll, beforeEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const home = mkdtempSync(join(tmpdir(), 'seomator-test-home-'));
process.env['SEOMATOR_HOME'] = home;
// Tests that set one of their own and remove it after come back to this one
beforeEach(() => {
  process.env['SEOMATOR_HOME'] ??= home;
});
afterAll(() => rmSync(home, { recursive: true, force: true }));
