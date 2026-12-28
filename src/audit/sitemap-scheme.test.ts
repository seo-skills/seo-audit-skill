/**
 * A sitemap that still lists `http://` addresses of a site read on https: its
 * pages are crawled at their https address like any other sitemap page.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Auditor, type AuditorOptions } from './auditor.js';
import { allResults } from '../testing/test-results.js';
import '../rules/loader.js';

const HOST = 'example.com';
const S = `https://${HOST}`;
const urlset = (urls: string[]) =>
  `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map((url) => `<url><loc>${url}</loc></url>`).join('')}</urlset>`;

/** Serve the start page, `/listed` and a sitemap of http:// addresses; returns every URL asked */
function serve(): string[] {
  const asked: string[] = [];
  const page = (path: string) => `<!doctype html><html lang="en"><head><title>Page ${path}</title></head><body><h1>${path}</h1></body></html>`;
  const files: Record<string, [type: string, body: string]> = {
    '/robots.txt': ['text/plain', `User-agent: *\nAllow: /\nSitemap: ${S}/sitemap.xml`],
    '/sitemap.xml': ['application/xml', urlset(['/', '/listed', '/gone'].map((path) => `http://${HOST}${path}`).concat(`http://other.example/x`))],
    '/': ['text/html', page('/')],
    '/listed': ['text/html', page('/listed')],
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request) => {
      const url = String(input instanceof Request ? input.url : input);
      asked.push(url);
      const at = new URL(url);
      const file = at.host === HOST ? files[at.pathname] : undefined;
      return new Response(file?.[1] ?? 'Not found', { status: file ? 200 : 404, headers: { 'content-type': file?.[0] ?? 'text/html' } });
    })
  );
  return asked;
}

afterEach(() => vi.unstubAllGlobals());

const crawl = (options: AuditorOptions = {}) =>
  new Auditor({ measureCwv: false, externalLinks: { enabled: false }, categories: ['crawl'], ...options }).auditWithCrawl(`${S}/`, 10, 2);

describe('a sitemap of http:// addresses of an https site', () => {
  it.each([[false], [true]])('has its pages crawled over https (several hosts: %s)', async (includeSubdomains) => {
    const asked = serve();
    const result = await crawl({ includeSubdomains });
    expect(result.coverage?.pages).toEqual([`${S}/`, `${S}/listed`, `${S}/gone`]);
    expect(result.coverage).toMatchObject({ sitemapPages: 2 });
    expect(asked.filter((url) => url === `${S}/listed`)).toHaveLength(1);
    expect(asked).not.toContain(`http://${HOST}/listed`);
    const rule = (id: string) => allResults(result).find((r) => r.ruleId === id && r.details?.['pageUrl'] === `${S}/`);
    expect(rule('crawl-sitemap-non-200')).toMatchObject({ status: 'fail', details: { clientErrorCount: 1, readUnderCrawlScheme: 3 } });
    expect(rule('crawl-sitemap-domain')).toMatchObject({ details: { httpCount: 3 } });
  }, 30_000);

  it('has them checked there when they are not crawled', async () => {
    serve();
    const result = await crawl({ crawlSitemapUrls: false });
    expect(result.coverage).toMatchObject({ sitemapEligible: 2, sitemapChecked: 2 });
  }, 30_000);
});
