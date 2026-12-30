// technical-www-redirect read the URL that was requested, not the one that
// served the page. A site that redirects its bare name to www. and declares
// the www. canonical is set up as it should be, and an audit started at the
// bare name warned "Current page is non-www but canonical points to www".
import { describe, it, expect, vi, afterEach } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { wwwRedirectRule } from './www-redirect.js';

afterEach(() => vi.unstubAllGlobals());

const page = '<html><head><link rel="canonical" href="https://www.example.com/"></head><body></body></html>';

describe('technical-www-redirect on a page that was served after a redirect', () => {
  it('judges the host that served the page', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 200 })));
    const result = await wwwRedirectRule.run(
      createTestContext(page, { url: 'https://example.com/', finalUrl: 'https://www.example.com/' })
    );
    expect(result.status).toBe('pass');
    expect(result.message).toBe('Canonical URL is set to www version');
  });

  it('still warns when the page is served from the host its canonical does not name', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 200 })));
    const result = await wwwRedirectRule.run(createTestContext(page, { url: 'https://example.com/' }));
    expect(result.status).toBe('warn');
    expect(result.message).toBe('Current page is non-www but canonical points to www');
  });
});
