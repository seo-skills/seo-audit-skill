/** What a crawl did not read, said in its coverage: pages a script fills, and sitemaps past this program's limits */
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { coverageLine } from '../reporters/coverage-line.js';
import type { SitemapFetchResult, SitemapGap } from '../types.js';
import { Auditor, type AuditorOptions } from './auditor.js';
import { sitemapLimits } from './coverage-counts.js';

let server: http.Server | undefined;
afterEach(() => {
  server?.closeAllConnections();
  server?.close();
  server = undefined;
});

const TEXT = '<h1>Lamps</h1><p>Lamps for the desk, the wall and the garden, sent within a week.</p>';
const page = (body: string) => `<!doctype html><html lang="en"><head><title>Shop</title></head><body>${body}<script src="/app.js"></script></body></html>`;
const SHELL = page('<div id="outer"></div>');
const urlset = (urls: string[]) => `<urlset>${urls.map((url) => `<url><loc>${url}</loc></url>`).join('')}</urlset>`;

/** A site of these bodies by path; `{base}` in them is its origin. What is not listed is a 404 */
async function serve(files: Record<string, string>): Promise<string> {
  server = http.createServer((req, res) => {
    const body = files[req.url!];
    if (body === undefined) return void res.writeHead(404, { 'content-type': 'text/html' }).end(page(TEXT));
    res.writeHead(200, { 'content-type': req.url!.endsWith('.xml') ? 'application/xml' : 'text/html' });
    res.end(body.replaceAll('{base}', base));
  });
  await new Promise<void>((done) => server!.listen(0, '127.0.0.1', done));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return base;
}

const crawl = async (base: string, options: AuditorOptions = {}) => new Auditor({ categories: ['core'], perHostDelayMs: 0, ...options }).auditWithCrawl(`${base}/`, 5, 1);

describe('pages that are a shell a script fills', () => {
  const site = { '/': SHELL, '/a': SHELL, '/b': SHELL, '/sitemap.xml': urlset(['{base}/a', '{base}/b']) };

  it('are counted, whether scored during the crawl or after, and change neither score nor state', async () => {
    const result = await crawl(await serve(site));
    expect(result.coverage?.shellPages).toBe(3);
    expect(result.completionState).toBe('completed');
    expect(coverageLine(result)).toContain('3 of 3 pages are a shell that a script fills, so what they hold was not read: run again with --render');
  });

  it('are counted among the pages, without the URLs that are none', async () => {
    const result = await crawl(await serve({ '/': page(`${TEXT}<a href="/a">Lamps</a><a href="/gone">Old</a>`), '/a': SHELL }));
    expect(result.coverage).toMatchObject({ measured: 3, errorResponses: 1, shellPages: 1 });
    expect(coverageLine(result)).toContain('1 of 2 pages is a shell');
  });

  it('are not named when there are none, or when a browser rendered them', async () => {
    const plain = await crawl(await serve({ '/': page(TEXT) }));
    expect(plain.coverage).not.toHaveProperty('shellPages');
    server!.close();
    const rendered = await crawl(await serve(site), {
      measureCwv: true,
      browserFetcher: async () => ({ html: page(TEXT), cwv: {} }) as never,
    });
    expect(rendered.coverage).not.toHaveProperty('shellPages');
  });

  it('are named on a page audited alone', async () => {
    const result = await new Auditor({ categories: ['core'] }).audit(`${await serve(site)}/a`);
    expect(result.coverage?.shellPages).toBe(1);
    expect(coverageLine(result)).toContain('The page is a shell that a script fills');
  });
});

describe('sitemaps past the limits', () => {
  const index = (children: number) => ({
    '/': page(TEXT),
    '/sitemap.xml': `<sitemapindex>${Array.from({ length: children }, (_, i) => `<sitemap><loc>{base}/s${i}.xml</loc></sitemap>`).join('')}</sitemapindex>`,
    ...Object.fromEntries(Array.from({ length: children }, (_, i) => [`/s${i}.xml`, urlset(['{base}/'])])),
  });

  it('are counted, and are no problem of the site', async () => {
    const result = await crawl(await serve(index(13)));
    expect(result.coverage?.sitemapsNotRead).toBe(3);
    expect(result.coverage).not.toHaveProperty('sitemapProblems');
    expect(coverageLine(result)).toContain('Sitemap limit: 3 sitemaps were not read, so pages only listed there may be missing');
  });

  it('are not mentioned when all were read', async () => {
    const result = await crawl(await serve(index(10)));
    for (const field of ['sitemapsNotRead', 'sitemapUrlLimit', 'sitemapProblems']) expect(result.coverage).not.toHaveProperty(field);
  });

  it('name the number of URLs one was cut at', () => {
    const read = (...gaps: SitemapGap[]) => ({ gaps }) as SitemapFetchResult;
    expect(sitemapLimits([read({ kind: 'truncated', limit: 50_000 }), read({ kind: 'unread', url: 'https://example.com/b.xml' })])).toEqual({ sitemapUrlLimit: 50_000, sitemapsNotRead: 1 });
    // One listed in two indexes is one sitemap; a 503 is a problem and no limit
    expect(sitemapLimits([read({ kind: 'unread', url: 'https://example.com/b.xml' }, { kind: 'unread', url: 'https://example.com/b.xml' }, { kind: 'fetch-failed', url: 'https://example.com/c.xml', status: 503 })])).toEqual({ sitemapsNotRead: 1 });
  });
});
