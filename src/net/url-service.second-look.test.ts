/** Answers a status check does not take at their first word: a HEAD sent to an error page, a server error */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkExternalLinks, notCheckedReason, unverifiedReason } from '../site/external-links.js';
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

  it('stays broken when the error stays', async () => {
    const calls = stub({ HEAD: [{ status: 502 }], GET: [{ status: 502 }] });
    expect((await check()).results.get(URL_)).toMatchObject({ status: 502, verdict: 'broken' });
    expect(calls).toHaveLength(4);
  });

  it('does not ask a 404 again', async () => {
    const calls = stub({ HEAD: [{ status: 404 }], GET: [{ status: 404 }] });
    await check();
    expect(calls).toHaveLength(2);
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
