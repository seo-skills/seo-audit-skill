import { describe, expect, it } from 'vitest';
import { runRules } from '../../testing/run-rules.js';
import { createTestContext } from '../../testing/test-context.js';

const run = async (html: string) => (await runRules(createTestContext(html, { url: 'https://example.com/google0123456789abcdef' }), ['url-slug-keywords']))['url-slug-keywords'];

describe('the file that proves who owns a site', () => {
  it('is not asked for keywords in its name', async () => {
    expect((await run('google-site-verification: google0123456789abcdef.html')).status).toBe('not-measured');
  });

  it('is no page with content at such an address', async () => {
    expect((await run('<html><body><h1>Report</h1></body></html>')).status).toBe('fail');
  });
});
