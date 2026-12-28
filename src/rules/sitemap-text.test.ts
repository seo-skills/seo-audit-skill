import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { fetchSitemap } from '../crawler/sitemap.js';
import { UrlService } from '../net/url-service.js';
import type { AuditContext } from '../types.js';
import { createTestContext } from '../testing/test-context.js';
import { sitemapValidRule } from './technical/sitemap-valid.js';
import { sitemapExistsRule } from './technical/sitemap-exists.js';
import { noindexInSitemapRule } from './crawl/noindex-in-sitemap.js';
import { sitemapDomainRule } from './crawl/sitemap-domain.js';

let server: Server | undefined;
afterEach(() => new Promise<void>((done) => (server ? server.close(() => done()) : done())));

interface Served {
  body: Buffer | string;
  encoding?: string;
}

/** A site whose robots.txt names one sitemap, and the context its page is audited with */
async function site(path: string, serve: (origin: string) => Served, html = '<p></p>', crawlerRead = true) {
  const requests: string[] = [];
  server = createServer((request, response) => {
    requests.push(`${request.method} ${request.url}`);
    const origin = `http://${request.headers.host}`;
    if (request.url === '/robots.txt') return void response.end(`User-agent: *\nSitemap: ${origin}${path}\n`);
    if (request.url !== path) return void response.writeHead(404).end('no');
    const { body, encoding } = serve(origin);
    response.writeHead(200, { 'content-type': 'application/gzip', ...(encoding && { 'content-encoding': encoding }) });
    response.end(body);
  });
  await new Promise<void>((done) => server!.listen(0, '127.0.0.1', done));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const context: AuditContext = createTestContext(html, { url: `${origin}/a` });
  context.urls = new UrlService({ siteUrl: origin });
  if (crawlerRead) {
    const read = await fetchSitemap(origin, `Sitemap: ${origin}${path}\n`);
    context.sitemapContent = read.content;
    context.sitemapContentUrl = read.sources[0];
    context.sitemapUrls = read.urls;
    context.sitemapDocuments = read.documents;
  }
  return { context, requests, origin };
}

const urlset = (origin: string) =>
  `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${origin}/a</loc></url></urlset>`;
const GZ = '/sitemap_index.xml.gz';

describe('technical-sitemap-valid with a gzip sitemap', () => {
  it.each([
    ['as a file', (origin: string) => ({ body: gzipSync(urlset(origin)) })],
    ['as a file, with Content-Encoding: gzip', (origin: string) => ({ body: gzipSync(urlset(origin)), encoding: 'gzip' })],
    ['packed twice', (origin: string) => ({ body: gzipSync(gzipSync(urlset(origin))), encoding: 'gzip' })],
  ])('passes one served %s, and does not ask for it again', async (_, serve) => {
    const { context, requests } = await site(GZ, serve);
    expect(await sitemapValidRule.run(context)).toMatchObject({ status: 'pass', details: { urlCount: 1 } });
    expect((await sitemapExistsRule.run(context)).status).toBe('pass');
    expect(requests.filter((request) => request === `GET ${GZ}`)).toHaveLength(1);
  });

  it('unpacks it where the audit has no sitemap of its own', async () => {
    const { context } = await site(GZ, (origin) => ({ body: gzipSync(urlset(origin)) }), '<p></p>', false);
    expect((await sitemapValidRule.run(context)).status).toBe('pass');
  });

  it('fails a gzip file that is cut short, in plain words', async () => {
    const { context } = await site(GZ, (origin) => ({ body: gzipSync(urlset(origin)).subarray(0, 40) }));
    const result = await sitemapValidRule.run(context);
    expect(result).toMatchObject({ status: 'fail', message: 'Sitemap is a gzip file that cannot be unpacked' });
  });

  it('says a sitemap whose Content-Encoding is broken could not be read', async () => {
    const { context } = await site(GZ, () => ({ body: 'not gzip', encoding: 'gzip' }));
    const result = await sitemapValidRule.run(context);
    expect(result.status).toBe('warn');
    expect(result.message).toContain('Could not read the sitemap robots.txt names');
  });

  it.each([
    ['packed', (text: string) => gzipSync(text)],
    ['plain', (text: string) => text],
  ])('still fails an invalid sitemap, %s', async (_, pack) => {
    const { context } = await site(GZ, () => ({ body: pack('<feed>Welcome</feed>') }));
    expect(await sitemapValidRule.run(context)).toMatchObject({ status: 'fail', message: 'Sitemap has invalid XML structure' });
  });
});

describe('the crawl rules that read a sitemap', () => {
  it('crawl-noindex-in-sitemap finds the page in a gzip sitemap', async () => {
    const { context } = await site(GZ, (origin) => ({ body: gzipSync(urlset(origin)) }), '<meta name="robots" content="noindex">');
    expect((await noindexInSitemapRule.run(context)).status).toBe('fail');
  });

  it('crawl-sitemap-domain says a sitemap that cannot be unpacked was not checked', async () => {
    const { context } = await site(GZ, (origin) => ({ body: gzipSync(urlset(origin)).subarray(0, 40) }));
    const result = await sitemapDomainRule.run(context);
    expect(result.status).toBe('warn');
    expect(result.message).toContain('cannot be unpacked');
  });

  it('crawl-sitemap-domain reads one the audit did not', async () => {
    const { context } = await site(GZ, (origin) => ({ body: gzipSync(urlset(origin)) }), '<p></p>', false);
    expect((await sitemapDomainRule.run(context)).status).toBe('pass');
  });
});
