import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { leakedSecretsRule } from './leaked-secrets.js';

// Put together here, so that no scanner takes this file for a leak
const TOKEN = ['gh', 'p_', 'aB3'.repeat(12)].join('');
const PAYMENT = ['sk', '_live_', 'x9Y8'.repeat(8)].join('');
const TEST_PAYMENT = ['sk', '_test_', 'x9Y8'.repeat(8)].join('');
const BODY = 'MIIEpAIBAAKCAQEA'.repeat(8);
const KEY = ['-----BEGIN RSA', ' PRIVATE KEY-----\n', BODY, '\n-----END RSA', ' PRIVATE KEY-----'].join('');

const run = (script: string) => leakedSecretsRule.run(createTestContext(`<html><body><script>${script}</script></body></html>`));

describe('a leaked secret in a report', () => {
  it('is masked in the text around it, which still says where it stands', async () => {
    const result = await run(`var githubToken = "${TOKEN}"; start();`);
    expect(result.status).toBe('fail');
    expect(JSON.stringify(result)).not.toContain(TOKEN.slice(0, 14));
    expect((result.details!.secrets as Array<{ context: string }>)[0]!.context).toContain('githubToken = "ghp_');
  });

  it.each([
    ['another secret', PAYMENT],
    ['a payment test key', TEST_PAYMENT],
  ])('does not show a part of %s beside it', async (_, other) => {
    const result = await run(`a("${other}","${TOKEN}","${other}")`);
    expect(JSON.stringify(result)).not.toContain(other.slice(0, 13));
    expect(JSON.stringify(result)).not.toContain(other.slice(-10));
  });

  it('shows nothing of a private key after its first line', async () => {
    const result = await run(`var k = \`${KEY}\`;`);
    expect(result.status).toBe('fail');
    expect(JSON.stringify(result)).not.toContain(BODY.slice(0, 6));
  });
});
