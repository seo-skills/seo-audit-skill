import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { slugKeywordsRule } from './slug-keywords.js';

const run = (path: string) => slugKeywordsRule.run(createTestContext('<html><body></body></html>', { url: `https://example.com${path}` }));

describe('the file that proves who owns a site', () => {
  it.each(['/google0123456789abcdef.html', '/google0123456789abcdef'])('is not asked for keywords in its name: %s', async (path) => {
    expect((await run(path)).status).toBe('pass');
  });

  it('is no other random name', async () => {
    expect((await run('/report0123456789abcdef')).status).toBe('fail');
  });
});
