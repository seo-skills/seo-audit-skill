/**
 * Questions about the origin (does http lead to https, do www. and the bare
 * name lead to one host) are asked once per crawl, at the audited URL, and
 * every page reads that answer.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AuditContext } from '../types.js';
import { UrlService } from '../net/url-service.js';
import { createTestContext } from '../testing/test-context.js';
import { httpsRedirectRule } from './security/https-redirect.js';
import { wwwRedirectRule } from './technical/www-redirect.js';

afterEach(() => vi.unstubAllGlobals());

/** Answers by URL, `location` for a redirect; anything else is a 200. Returns what was sent */
function serve(routes: Record<string, { status: number; location?: string } | 'down' | 'no-head'> = {}): string[] {
  const sent: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      sent.push(`${init.method} ${url}`);
      const route = routes[url] ?? { status: 200 };
      if (route === 'down') throw new TypeError('fetch failed');
      if (route === 'no-head') return new Response(null, init.method === 'HEAD' ? { status: 405 } : { status: 301, headers: { location: 'https://site.test/' } });
      return new Response(null, { status: route.status, headers: { 'content-type': 'text/html', ...(route.location && { location: route.location }) } });
    })
  );
  return sent;
}

function pages(paths: string[], html = '<html></html>', siteUrl = 'https://site.test/'): AuditContext[] {
  const urls = new UrlService({ siteUrl });
  return paths.map((path) => createTestContext(html, { url: new URL(path, siteUrl).href, urls }));
}

describe('security-https-redirect', () => {
  it('asks once for a whole crawl, and every page reads the answer', async () => {
    const sent = serve({ 'http://site.test/': { status: 301, location: 'https://site.test/' } });
    const results = await Promise.all(pages(['/', '/a', '/b?x=1', '/c']).map((page) => httpsRedirectRule.run(page)));
    expect(results.map((r) => r.status)).toEqual(['pass', 'pass', 'pass', 'pass']);
    expect(sent).toEqual(['HEAD http://site.test/']);
  });

  it('judges a missing page by its origin, not by its own 404', async () => {
    serve({ 'http://site.test/gone': { status: 404 } });
    const [page] = pages(['/gone']);
    expect((await httpsRedirectRule.run(page)).message).toBe('HTTP version is accessible without redirecting to HTTPS');
  });

  it('asks a single page at its own URL', async () => {
    const sent = serve();
    await httpsRedirectRule.run(createTestContext('<html></html>', { url: 'https://site.test/a?b=1' }));
    expect(sent).toEqual(['HEAD http://site.test/a?b=1']);
  });

  it('believes GET when the server refuses HEAD', async () => {
    serve({ 'http://site.test/': 'no-head' });
    expect((await httpsRedirectRule.run(pages(['/'])[0])).status).toBe('pass');
  });

  it('reads an http URL the crawl already asked', async () => {
    const sent = serve();
    const [page] = pages(['/a'], undefined, 'http://site.test/');
    page.urls!.recordFirstHop('http://site.test/', { status: 301, location: 'https://site.test/' });
    expect(await httpsRedirectRule.run(page)).toMatchObject({ status: 'pass', details: { redirectLocation: 'https://site.test/' } });
    expect(sent).toEqual([]);
  });
});

describe('technical-www-redirect', () => {
  const canonical = (href: string) => `<html><head><link rel="canonical" href="${href}"></head></html>`;

  it('asks each name once for a whole crawl, and still reads each page\'s canonical', async () => {
    const sent = serve();
    const urls = new UrlService({ siteUrl: 'https://site.test/' });
    const run = (html: string, path: string) => wwwRedirectRule.run(createTestContext(html, { url: `https://site.test${path}`, urls }));
    expect((await run(canonical('https://site.test/a'), '/a')).status).toBe('pass');
    expect((await run(canonical('https://www.site.test/b'), '/b')).status).toBe('warn');
    expect((await run('<html></html>', '/c')).status).toBe('fail');
    expect(sent).toEqual(['HEAD https://www.site.test/', 'HEAD https://site.test/']);
  });

  it('passes a page without a canonical when one name redirects to the other', async () => {
    serve({ 'https://www.site.test/': { status: 301, location: 'https://site.test/' } });
    const result = await wwwRedirectRule.run(pages(['/a'])[0]);
    expect(result).toMatchObject({ status: 'pass', message: 'www and non-www both lead to site.test' });
  });

  it('passes when the other name does not answer', async () => {
    serve({ 'https://www.site.test/': 'down' });
    expect((await wwwRedirectRule.run(pages(['/a'])[0])).message).toMatch(/^www\.site\.test does not respond/);
  });
});
