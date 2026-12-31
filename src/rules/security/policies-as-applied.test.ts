/** A policy is judged as a browser applies it: the last known value of a list, and nothing of one that only reports */
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { referrerPolicyRule } from './referrer-policy.js';
import { trustedTypesRule } from './trusted-types.js';

describe('security-referrer-policy', () => {
  const header = async (value: string) => referrerPolicyRule.run(createTestContext('<p>Text</p>', { headers: { 'referrer-policy': value } }));
  const meta = async (value: string) => referrerPolicyRule.run(createTestContext(`<meta name="referrer" content="${value}">`));

  it('applies the last value a browser knows', async () => {
    expect(await header('no-referrer-when-downgrade, same-origin')).toMatchObject({ status: 'pass', message: 'Referrer-Policy is set to "same-origin" (recommended)' });
    expect(await header('strict-origin, some-later-value')).toMatchObject({ status: 'pass', details: { applied: 'strict-origin' } });
  });

  it('still warns of an unsafe value that applies, and of a list with none it knows', async () => {
    expect(await header('no-referrer, unsafe-url')).toMatchObject({ status: 'warn', message: expect.stringContaining('leaks') });
    expect(await header('foo, bar')).toMatchObject({ status: 'warn', message: 'Invalid Referrer-Policy value: "foo, bar"' });
  });

  it('reads no list in a meta tag, which holds one value', async () => {
    expect((await meta('origin, same-origin')).message).toContain('Invalid');
    expect((await meta('same-origin')).status).toBe('pass');
  });
});

describe('security-trusted-types', () => {
  const run = async (name: string, value: string) => trustedTypesRule.run(createTestContext('<p>Text</p>', { headers: { [name]: value } }));
  const REPORT = 'content-security-policy-report-only';

  it('says that a report-only policy enforces nothing', async () => {
    expect(await run(REPORT, "script-src 'self'")).toMatchObject({
      status: 'warn',
      message: 'The Content-Security-Policy is report-only, so it blocks nothing; nor does it set require-trusted-types-for',
      details: { reportOnly: true },
    });
    expect(await run(REPORT, "require-trusted-types-for 'script'")).toMatchObject({ status: 'pass', message: expect.stringContaining('nothing is enforced yet') });
  });

  it('says what it said of a policy that is enforced', async () => {
    const result = await run('content-security-policy', "script-src 'self'");
    expect(result).toMatchObject({ status: 'warn', message: expect.stringMatching(/^Content-Security-Policy does not set/) });
    expect(result.details).not.toHaveProperty('reportOnly');
  });
});
