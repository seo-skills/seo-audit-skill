// Each URL answers for itself whether it has a Markdown form, so a crawl asks
// a bounded number of pages and reports the rest as not measured.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SiteContext, SitePageInfo } from '../../types.js';
import { UrlService } from '../../net/url-service.js';
import { createTestContext } from '../../testing/test-context.js';
import { markdownPageRule } from './markdown-page.js';

afterEach(() => vi.unstubAllGlobals());

/** A site that answers everything with HTML. Returns what was asked */
function serve(): string[] {
  const sent: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      sent.push(url);
      return new Response('<html></html>', { status: 200, headers: { 'content-type': 'text/html' } });
    })
  );
  return sent;
}

describe('geo-markdown-page in a crawl', () => {
  const site = (paths: string[], depth: Record<string, number> = {}): SiteContext =>
    ({
      pages: new Map(paths.map((path) => [`https://site.test${path}`, { statusCode: 200 } as SitePageInfo])),
      depthByUrl: new Map(paths.map((path) => [`https://site.test${path}`, depth[path] ?? 1])),
      normalize: (url: string) => url,
    }) as unknown as SiteContext;

  async function run(graph: SiteContext, paths: string[], maxPages: number) {
    const urls = new UrlService({ siteUrl: 'https://site.test/' });
    const results = await Promise.all(
      paths.map((path) => markdownPageRule.run(createTestContext('', { url: `https://site.test${path}`, urls, site: graph }), { max_pages: maxPages }))
    );
    return results.map((r) => r.status);
  }

  it('asks max_pages pages, the nearest to the start page first, whatever order they come in', async () => {
    const sent = serve();
    const paths = ['/', '/deep', '/b', '/a', '/c'];
    const graph = site(paths, { '/': 0, '/deep': 4 });
    expect(await run(graph, paths, 2)).toEqual(['pass', 'not-measured', 'warn', 'warn', 'not-measured']);
    expect(sent).toHaveLength(4);
    expect(await run(site([...paths].reverse(), { '/': 0, '/deep': 4 }), paths, 2)).toEqual(['pass', 'not-measured', 'warn', 'warn', 'not-measured']);
  });

  it('asks every page of a crawl within the limit', async () => {
    serve();
    expect(await run(site(['/', '/a', '/b']), ['/', '/a', '/b'], 2)).toEqual(['pass', 'warn', 'warn']);
  });

  it('says why a page was not asked', async () => {
    serve();
    const graph = site(['/a', '/b']);
    const result = await markdownPageRule.run(createTestContext('', { url: 'https://site.test/b', site: graph }), { max_pages: 1 });
    expect(result).toMatchObject({ status: 'not-measured', reason: 'could-not-verify', details: { maxPages: 1 } });
    expect(result.message).toContain('max_pages');
  });
});
