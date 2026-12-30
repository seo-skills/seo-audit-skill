/**
 * A file of the site's own that most of its pages ask for and that is not
 * there: one fault of the whole site, told apart from a page's own mistake
 * and from other sites' files.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Auditor } from '../audit/auditor.js';
import { createTestContext } from '../testing/test-context.js';
import type { PlaywrightFetchResult } from '../crawler/playwright-fetcher.js';
import type { AuditContext, FailedRequestInfo, RuleResult } from '../types.js';
import { findMissingFiles } from './missing-files.js';

const PAGES = 6;

const failed = (url: string, resourceType: string, statusCode?: number): FailedRequestInfo => ({
  url,
  resourceType,
  method: 'GET',
  failure: statusCode ? `HTTP ${statusCode}` : 'net::ERR_NAME_NOT_RESOLVED',
  ...(statusCode && { statusCode }),
});

/** A crawl's pages, each with the requests that failed on it; undefined for one that was not rendered */
const pages = (requests: Array<FailedRequestInfo[] | undefined>, host = 'example.com'): AuditContext[] =>
  requests.map((failedRequests, i) =>
    createTestContext('', {
      url: `https://${host}/p${i}`,
      ...(failedRequests && { renderDiagnostics: { pageErrors: [], consoleMessages: [], failedRequests } }),
    })
  );

describe('findMissingFiles', () => {
  const FONT = failed('https://example.com/brand.woff2', 'font', 404);
  const urls = (contexts: AuditContext[], host = 'example.com') => [...(findMissingFiles(contexts).get(host)?.pagesByUrl ?? [])];

  it('counts a file on more than half of the rendered pages, once a page', () => {
    expect(urls(pages([[FONT, FONT], [FONT], [FONT], [], [], undefined, undefined]))).toEqual([['https://example.com/brand.woff2', 3]]);
    expect(urls(pages([[FONT], [FONT], [FONT], [], [], []]))).toEqual([]);
  });

  it('says nothing of a crawl of fewer than five rendered pages', () => {
    expect(urls(pages([[FONT], [FONT], [FONT], [FONT], undefined]))).toEqual([]);
  });

  it('leaves out other sites, data requests and answers that do not say the file is gone', () => {
    const others = [
      failed('https://example.com/pagead/images/icon.png', 'image', 404),
      failed('https://widgets.other.net/w.js', 'script', 404),
      failed('https://example.com/api/me', 'fetch', 404),
      failed('https://example.com/busy.css', 'stylesheet', 503),
      failed('https://example.com/guarded.css', 'stylesheet', 403),
      failed('https://example.com/unanswered.js', 'script'),
    ];
    expect(urls(pages(Array.from({ length: PAGES }, () => others)))).toEqual([]);
  });

  it("judges each host of a wider crawl by its own pages", () => {
    const docs = pages(Array.from({ length: 5 }, () => [FONT]), 'docs.example.com');
    const main = pages(Array.from({ length: 20 }, () => []));
    expect(urls([...docs, ...main], 'docs.example.com')).toEqual([['https://example.com/brand.woff2', 5]]);
    expect(urls([...docs, ...main])).toEqual([]);
  });
});

describe('js-failed-requests in a crawl', () => {
  let origin = '';
  const link = (i: number) => `<a href="/p${i}">Page ${i}</a>`;
  const html = `<!doctype html><html lang="en"><head><title>Fixture</title></head><body>${Array.from({ length: PAGES - 1 }, (_, i) => link(i + 1)).join('')}</body></html>`;
  const server = http.createServer((req, res) => {
    const known = req.url === '/' || /^\/p\d$/.test(req.url!);
    res.writeHead(known ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' });
    res.end(known ? html : '');
  });

  const crawl = async (requestsOf: (path: string) => FailedRequestInfo[]): Promise<RuleResult[]> => {
    const render = async (url: string): Promise<PlaywrightFetchResult> => ({
      html,
      statusCode: 200,
      responseTime: 50,
      cwv: {},
      diagnostics: { pageErrors: [], consoleMessages: [], failedRequests: requestsOf(new URL(url).pathname) },
    });
    const result = await new Auditor({ measureCwv: true, categories: ['js'], browserFetcher: render }).auditWithCrawl(`${origin}/`, PAGES, 2);
    return result.categoryResults.flatMap((category) => category.results).filter((r) => r.ruleId === 'js-failed-requests' && r.status !== 'not-measured');
  };

  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => {
    server.closeAllConnections();
    server.close();
  });

  it('fails a font of the site that is missing on every page, and says it is the whole site', async () => {
    const results = await crawl((path) => [
      failed(`${origin}/fonts/brand.woff2`, 'font', 404),
      ...(path === '/p1' ? [failed(`${origin}/p1.js`, 'script', 404)] : []),
    ]);
    expect(results).toHaveLength(PAGES);
    for (const result of results) {
      expect(result.status).toBe('fail');
      expect(result.message).toContain(
        `1 file of the site's own is missing on most of its pages, so broken for the whole site: font HTTP 404: ${origin}/fonts/brand.woff2 (on 6 of 6 pages rendered)`
      );
      expect(result.message).not.toContain('non-critical');
      expect(result.details?.missingAcrossSite).toEqual([{ url: `${origin}/fonts/brand.woff2`, resourceType: 'font', pages: 6, renderedPages: 6 }]);
    }
    expect(results.filter((r) => r.message.includes(`; also 1 script/stylesheet request failed on this page: script HTTP 404: ${origin}/p1.js`))).toHaveLength(1);
  }, 30_000);

  it("keeps a page's own missing image, other sites' files and cancelled requests as they were", async () => {
    const results = await crawl((path) => [
      failed('https://widgets.other.net/pixel.gif', 'image', 404),
      { ...failed(`${origin}/api/visit`, 'fetch'), failure: 'net::ERR_ABORTED' },
      ...(path === '/p1' ? [failed(`${origin}/photo.jpg`, 'image', 404)] : []),
    ]);
    expect(results.map((r) => r.status)).toEqual(Array(PAGES).fill('warn'));
    expect(results.every((r) => r.message.includes('non-critical'))).toBe(true);
  }, 30_000);
});
