// Each URL answers for itself whether it has a Markdown form, so a crawl asks
// a bounded number of pages and reports the rest as not measured.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SiteContext, SitePageInfo } from '../../types.js';
import { UrlService } from '../../net/url-service.js';
import { createTestContext } from '../../testing/test-context.js';
import { markdownPageRule } from './markdown-page.js';
import { markdownResponseRule } from './markdown-response.js';
import { wellKnownAgentRule } from './well-known.js';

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

  it('does not count a linked file among the pages it asks: no rule runs on one', async () => {
    serve();
    const graph = site(['/a.pdf', '/b', '/c', '/d'], { '/d': 2 });
    graph.pages!.get('https://site.test/a.pdf')!.notHtml = true;
    expect(await run(graph, ['/b', '/c', '/d'], 2)).toEqual(['warn', 'warn', 'not-measured']);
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

describe('geo-markdown-page and geo-markdown-response when the site turns requests away', () => {
  // The URL service waits and asks again after a 429, so its last answer is given here
  let statusOf: (url: string) => number;
  const urls = { get: async (url: string) => ({ status: statusOf(url), contentType: 'text/html', bytes: new TextEncoder().encode('<html></html>') }) } as unknown as UrlService;
  const ask = (rule: typeof markdownPageRule, path: string, head = '') =>
    rule.run(createTestContext(`<html><head>${head}</head><body></body></html>`, { url: `https://site.test${path}`, urls }));
  const names = (href: string) => `<link rel="alternate" type="text/markdown" href="${href}">`;

  it.each([0, 403, 429, 503])('does not take %i for "there is none"', async (status) => {
    statusOf = () => status;
    expect(await ask(markdownPageRule, '/blog')).toMatchObject({ status: 'not-measured', reason: 'could-not-verify' });
    expect(await ask(markdownResponseRule, '/')).toMatchObject({ status: 'not-measured', reason: 'could-not-verify' });
  });

  it('still warns when the site answers that there is none', async () => {
    statusOf = (url) => (url.endsWith('.md') ? 404 : 200);
    expect((await ask(markdownPageRule, '/blog')).status).toBe('warn');
    expect((await ask(markdownPageRule, '/blog', names('/blog.md'))).status).toBe('warn');
    expect((await ask(markdownResponseRule, '/')).status).toBe('warn');
  });

  it("takes the page's word for its own version, and not for another file", async () => {
    statusOf = () => 429;
    expect(await ask(markdownPageRule, '/blog', names('/blog.md'))).toMatchObject({ status: 'pass', details: { via: 'declared' } });
    expect((await ask(markdownPageRule, '/blog', names('/llms.txt'))).status).toBe('not-measured');
  });
});

describe('geo-well-known', () => {
  it('finds the server card under /.well-known/mcp/', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        String(url).endsWith('/.well-known/mcp/server-card.json')
          ? new Response('{"transport":{"type":"streamable-http"}}', { status: 200, headers: { 'content-type': 'application/json' } })
          : new Response('no', { status: 404, headers: { 'content-type': 'text/plain' } })
      )
    );
    const result = await wellKnownAgentRule.run(createTestContext('', { url: 'https://site.test/', urls: new UrlService({ siteUrl: 'https://site.test/' }) }));
    expect(result).toMatchObject({ status: 'pass', details: { found: ['/.well-known/mcp/server-card.json'] } });
  });
});
