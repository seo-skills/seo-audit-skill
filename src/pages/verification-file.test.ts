import { describe, expect, it } from 'vitest';
import { runRules } from '../testing/run-rules.js';
import { createTestContext } from '../testing/test-context.js';

async function answers(html: string) {
  const results = await runRules(createTestContext(html, { url: 'https://example.com/google0a1b.html' }), ['core-title-present', 'core-favicon-present', 'core-nosnippet']);
  return Object.fromEntries(Object.values(results).map((result) => [result.ruleId, result.reason ?? result.status]));
}

describe('a file that proves who owns the site', () => {
  it('is not asked for a title or an icon', async () => {
    const asked = await answers('google-site-verification: google0a1b.html\n');
    expect(asked).toEqual({ 'core-title-present': 'not-applicable', 'core-favicon-present': 'not-applicable', 'core-nosnippet': 'pass' });
  });

  it('is only that file, not a page that mentions it or an empty one', async () => {
    for (const html of ['<p>google-site-verification: google0a1b.html</p>', 'google-site-verification: google0a1b.html <h1>Shop</h1>', '']) {
      expect((await answers(html))['core-title-present'], html).toBe('fail');
    }
  });
});
