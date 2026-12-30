import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { leakedSecretsRule } from './leaked-secrets.js';

describe('security-leaked-secrets on a page with a large embedded file', () => {
  it('reads megabytes of letters or digits in a moment, and still names the database address', async () => {
    const html = `<img src="data:image/png;base64,${'Ab3'.repeat(700_000)}"><p>${'7'.repeat(300_000)}</p><script>const db = 'https://shop-test.firebaseio.com';</script>`;
    const started = performance.now();
    const result = await leakedSecretsRule.run(createTestContext(html));
    expect(performance.now() - started).toBeLessThan(5_000);
    expect(JSON.stringify(result.details)).toContain('Firebase URL');
  }, 20_000);
});
