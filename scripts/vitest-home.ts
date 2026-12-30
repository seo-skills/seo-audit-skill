/**
 * Every test file gets a data directory of its own.
 *
 * A test that stores an audit without naming a database wrote it to the
 * developer's `~/.seomator`: `audit-session.test.ts` left three interrupted
 * audits of session.test there on every run of the suite.
 */
import { afterAll, beforeEach, vi } from 'vitest';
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

/**
 * Many tests stub `fetch` and audit a made-up https:// site. The certificate
 * reading does not go through `fetch`, so it would look that host up for real:
 * here every certificate is unreadable. A test about certificates calls
 * `vi.unmock` on `src/net/tls.js` and serves its own.
 */
vi.mock('../src/net/tls.js', async (original) => {
  const actual = await original<typeof import('../src/net/tls.js')>();
  const readCertificate: typeof actual.readCertificate = async (url) => ({
    host: actual.tlsHostOf(url),
    checkedAt: Date.now(),
    failure: 'network',
    message: 'certificates are not read in tests',
  });
  return { ...actual, readCertificate };
});
