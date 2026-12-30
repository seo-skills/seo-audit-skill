/** Answers a status check does not take at their first word: a HEAD sent to an error page, a server error */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkExternalLinks, externalLinksExtras, notCheckedReason, unverifiedReason } from '../site/external-links.js';
import { UrlService } from './url-service.js';

type Answer = { status: number; url?: string };

/** The answers of each method in turn; the last one stays */
function stub(answers: { HEAD: Answer[]; GET: Answer[] }) {
  const calls: string[] = [];
  vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
    const method = (init?.method ?? 'GET') as 'HEAD' | 'GET';
    calls.push(method);
    const { status, url } = answers[method].length > 1 ? answers[method].shift()! : answers[method][0]!;
    return Object.defineProperty(new Response(null, { status }), 'url', { value: url ?? String(input) });
  });
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

const PDF = 'https://law.example/File/GeneratePdf?no=1';
const links = (href: string) => [{ url: 'https://shop.test/', links: [{ href, text: 'x', isInternal: false, isNoFollow: false }] }];
const service = () => new UrlService({ siteUrl: 'https://shop.test/' });

describe('a HEAD that is sent to an error page', () => {
  it('is confirmed with a GET, whose answer counts', async () => {
    const calls = stub({ HEAD: [{ status: 200, url: 'https://law.example/Home/ErrorPage?code=405' }], GET: [{ status: 200 }] });
    expect(await service().status(PDF)).toMatchObject({ status: 200, finalUrl: PDF });
    expect(calls).toEqual(['HEAD', 'GET']);
  });

  it('costs no second request when it leads anywhere else', async () => {
    const calls = stub({ HEAD: [{ status: 200, url: 'https://law.example/new' }], GET: [{ status: 200 }] });
    await service().status(PDF);
    expect(calls).toEqual(['HEAD']);
  });
});

describe('an external link that answers 500, 502 or 504', () => {
  const URL_ = 'https://partner.example/';
  const check = (urls = service()) => checkExternalLinks(urls, links(URL_), { maxUrls: 10, budgetMs: 5_000 });

  it('is asked once more, and the second answer counts', async () => {
    stub({ HEAD: [{ status: 500 }, { status: 200 }], GET: [{ status: 500 }] });
    const urls = service();
    expect((await check(urls)).results.get(URL_)).toMatchObject({ status: 200, verdict: 'ok' });
    expect(await urls.status(URL_)).toMatchObject({ status: 200 });
  });

  it('could not be verified when the error stays', async () => {
    const calls = stub({ HEAD: [{ status: 502 }], GET: [{ status: 502 }] });
    const result = await check();
    expect(result.results.get(URL_)).toMatchObject({ status: 502, verdict: 'blocked' });
    expect(calls).toHaveLength(4);
    expect(externalLinksExtras(result)).toMatchObject({ broken: 0, couldNotVerify: 1, unverifiedTargets: [{ url: URL_, reason: 'server error (HTTP 502)' }] });
  });

  it('is broken when the error stays on a host of the audited domain, or the page is gone', async () => {
    const own = 'https://app.shop.test/';
    stub({ HEAD: [{ status: 500 }], GET: [{ status: 500 }] });
    const urls = service();
    const { results } = await checkExternalLinks(urls, links(own), { maxUrls: 10, budgetMs: 5_000 });
    expect(results.get(own)).toMatchObject({ status: 500, verdict: 'broken' });
    // What the run knows of its own pages and images is not changed
    expect(await urls.status(`https://shop.test/page`)).toMatchObject({ status: 500, verdict: 'broken' });
    for (const status of [404, 410]) {
      stub({ HEAD: [{ status }], GET: [{ status }] });
      expect((await check()).results.get(URL_)).toMatchObject({ status, verdict: 'broken' });
    }
  });

  it('does not ask a 404 again', async () => {
    const calls = stub({ HEAD: [{ status: 404 }], GET: [{ status: 404 }] });
    await check();
    expect(calls).toHaveLength(2);
  });
});

describe('a server that cannot parse the language `*`', () => {
  it('is asked for the language a page is, and answers', async () => {
    const languages: Array<string | undefined> = [];
    const server = http.createServer((req, res) => {
      languages.push(req.headers['accept-language']);
      res.writeHead(req.headers['accept-language'] === '*' ? 500 : 200).end();
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    try {
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
      expect((await service().status(url)).status).toBe(200);
      expect((await service().get(url, { method: 'GET' })).status).toBe(200);
      expect(new Set(languages)).toEqual(new Set(['en-US,en;q=0.5']));
    } finally {
      server.close();
    }
  });
});

describe('the words for a link without a verdict', () => {
  it('calls a 503 unavailable and a 429 rate-limited', () => {
    expect(unverifiedReason({ status: 503, rateLimited: true })).toBe('unavailable (HTTP 503)');
    expect(unverifiedReason({ status: 429, rateLimited: true })).toBe('rate-limited (HTTP 429)');
  });

  it('says which limit left a link out', async () => {
    stub({ HEAD: [{ status: 200 }], GET: [{ status: 200 }] });
    const over = await checkExternalLinks(service(), links(PDF), { maxUrls: 0, budgetMs: 5_000 });
    expect(notCheckedReason(over, PDF)).toContain('max_urls');
    vi.stubGlobal('fetch', (_: string, init?: RequestInit) => new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('stopped')))));
    const late = await checkExternalLinks(service(), links(PDF), { maxUrls: 10, budgetMs: 20 });
    expect(notCheckedReason(late, PDF)).toContain('max_seconds');
  });
});
