import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { slugKeywordsRule } from './slug-keywords.js';

const run = (html: string) => slugKeywordsRule.run(createTestContext(html, { url: 'https://example.com/google0123456789abcdef' }));

describe('the file that proves who owns a site', () => {
  it('is not asked for keywords in its name', async () => {
    expect((await run('google-site-verification: google0123456789abcdef.html')).status).toBe('pass');
  });

  it('is no page with content at such an address', async () => {
    expect((await run('<html><body><h1>Report</h1></body></html>')).status).toBe('fail');
  });
});
