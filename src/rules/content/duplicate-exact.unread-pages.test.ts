/** Pages of which the HTML holds nothing but the menu cannot be called copies */
import { describe, expect, it } from 'vitest';
import { createTestSite } from '../../testing/test-context.js';
import { duplicateExactRule } from './duplicate-exact.js';
const page = (title: string, main = '') =>
  `<html><head><title>${title}</title></head><body><nav><a href="/a">Products and prices</a> <a href="/b">About the company and its people</a></nav><main>${main}</main><script src="/app.js"></script></body></html>`;
const first = async (pages: Array<{ url: string; html: string }>) => {
  const { contexts } = await createTestSite(pages);
  return duplicateExactRule.run(contexts.get(pages[0]!.url)!);
};

describe('content-duplicate-exact', () => {
  it('does not compare pages without text of their own that have titles of their own', async () => {
    const result = await first([
      { url: 'https://example.com/one', html: page('One') },
      { url: 'https://example.com/two', html: page('Two') },
    ]);
    expect(result).toMatchObject({ reason: 'not-compared' });
    expect(result.message).toContain('has another title');
  });

  it('still reports one page at two addresses, read or not', async () => {
    const text = '<p>The same paragraph about the same subject stands on both of these pages, word for word.</p>';
    for (const main of ['', text]) {
      const result = await first([
        { url: 'https://example.com/one', html: page('One', main) },
        { url: 'https://example.com/two', html: page('One', main) },
      ]);
      expect(result.status).toMatch(/warn|fail/);
      expect(result.reason).toBeUndefined();
    }
  });
});
