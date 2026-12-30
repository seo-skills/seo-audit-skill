/**
 * The run's URL service: each distinct request once, settled external
 * answers persisted, nothing else persisted, and a verdict that only calls a
 * link broken when its target is gone.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { UrlService, redirectChain, verdictFor } from './url-service.js';
import { OPEN_POLICY, runWithNetPolicy, type NetPolicy } from './policy.js';
import { LinkCache } from '../storage/link-cache.js';

type Answer = number | 'dns' | 'refused' | 'network' | { status: number; headers?: Record<string, string>; body?: string };

/** Stub fetch: per-URL (and optionally per-method) answers, every request recorded */
function stub(answers: Record<string, Answer | { HEAD?: Answer; GET?: Answer }> = {}, delayMs = 0) {
  const calls: Array<{ method: string; url: string; headers: Record<string, string>; redirect?: string }> = [];
  let inFlight = 0;
  const peak = { value: 0 };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';
      calls.push({ method, url, headers: (init?.headers ?? {}) as Record<string, string>, ...(init?.redirect && { redirect: init.redirect }) });
      inFlight++;
      peak.value = Math.max(peak.value, inFlight);
      try {
        if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
        const entry = answers[url] ?? 200;
        const answer: Answer =
          typeof entry === 'object' && ('HEAD' in entry || 'GET' in entry)
            ? ((entry as { HEAD?: Answer; GET?: Answer })[method as 'HEAD' | 'GET'] ?? 200)
            : (entry as Answer);
        if (answer === 'dns' || answer === 'refused' || answer === 'network') {
          const code = answer === 'dns' ? 'ENOTFOUND' : answer === 'refused' ? 'ECONNREFUSED' : 'ECONNRESET';
          throw Object.assign(new TypeError('fetch failed'), { cause: { code } });
        }
        const { status, headers, body } = typeof answer === 'number' ? { status: answer, headers: {}, body: 'body' } : { body: 'body', ...answer };
        return new Response(method === 'HEAD' || status === 204 ? null : body, { status, headers });
      } finally {
        inFlight--;
      }
    })
  );
  return { calls, peak };
}

const dirs: string[] = [];
function tempCache(): LinkCache {
  const dir = mkdtempSync(join(tmpdir(), 'seomator-links-'));
  dirs.push(dir);
  return new LinkCache({ dbPath: join(dir, 'link-cache.db'), ttlDays: 7 });
}

afterEach(() => {
  vi.unstubAllGlobals();
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

const SITE = 'https://site.test/';
const EXT = 'https://other.test/page';

describe('verdicts', () => {
  it('calls a target broken only when it is gone', () => {
    expect(verdictFor(200)).toBe('ok');
    expect(verdictFor(301)).toBe('ok');
    expect(verdictFor(404)).toBe('broken');
    expect(verdictFor(410)).toBe('broken');
    expect(verdictFor(500)).toBe('broken');
    expect(verdictFor(0, 'dns')).toBe('broken');
    expect(verdictFor(0, 'redirect-loop')).toBe('unknown');
  });

  it('calls a refusal or silence "could not verify", never broken', () => {
    for (const status of [401, 403, 429, 503, 999]) expect(verdictFor(status)).toBe('blocked');
    expect(verdictFor(0, 'timeout')).toBe('unknown');
    expect(verdictFor(0, 'network')).toBe('unknown');
  });
});

describe('one request per distinct question', () => {
  it('sends one HEAD for many concurrent askers of the same URL', async () => {
    const { calls } = stub({}, 20);
    const service = new UrlService({ siteUrl: SITE });
    const answers = await Promise.all(Array.from({ length: 10 }, () => service.status(EXT)));
    expect(answers.every((a) => a.verdict === 'ok')).toBe(true);
    expect(calls).toEqual([expect.objectContaining({ method: 'HEAD', url: EXT })]);
    await service.status(EXT);
    expect(calls).toHaveLength(1);
  });

  it('keeps requests with different headers, redirects or ranges apart', async () => {
    const { calls } = stub();
    const service = new UrlService({ siteUrl: SITE });
    await service.status(EXT);
    await service.get(EXT, { method: 'GET', headers: { Accept: 'text/markdown' } });
    await service.get(EXT, { method: 'GET', followRedirects: false });
    await service.get(EXT, { needBytes: 512 });
    expect(calls).toHaveLength(4);
  });

  it('confirms a failed HEAD with GET, and trusts GET', async () => {
    const { calls } = stub({ [EXT]: { HEAD: 405, GET: 200 } });
    const info = await new UrlService({ siteUrl: SITE }).status(EXT);
    expect(info.status).toBe(200);
    expect(calls.map((c) => c.method)).toEqual(['HEAD', 'GET']);
  });
});

describe('the bodies kept in memory', () => {
  const body = 'x'.repeat(400);
  const page = (n: number) => `https://other.test/p${n}`;

  it('stay under the limit: the oldest is forgotten and asked for again, the rest are not', async () => {
    const { calls } = stub(Object.fromEntries([1, 2, 3].map((n) => [page(n), { status: 200, body }])));
    const service = new UrlService({ siteUrl: SITE, memoBodyBytes: 1000 });
    const first = await service.get(page(1), { needBytes: 'all' });
    await service.get(page(2), { needBytes: 'all' });
    await service.get(page(1), { needBytes: 'all' });
    expect(calls).toHaveLength(2);

    // 1,200 bytes with the third: the first goes, and whoever holds its answer keeps it
    await service.get(page(3), { needBytes: 'all' });
    expect(first.bytes).toHaveLength(400);
    await service.get(page(2), { needBytes: 'all' });
    await service.get(page(3), { needBytes: 'all' });
    expect(calls).toHaveLength(3);
    expect((await service.get(page(1), { needBytes: 'all' })).bytes).toHaveLength(400);
    expect(calls.map((c) => c.url)).toEqual([page(1), page(2), page(3), page(1)]);
  });

  it('keep a body larger than the limit until the next one, and every answer without a body', async () => {
    const { calls } = stub({ [page(1)]: { status: 200, body: 'x'.repeat(5000) }, [page(2)]: { status: 200, body } });
    const service = new UrlService({ siteUrl: SITE, memoBodyBytes: 1000 });
    await service.status(EXT);
    await service.get(page(1), { needBytes: 'all' });
    await service.get(page(1), { needBytes: 'all' });
    expect(calls).toHaveLength(2);
    await service.get(page(2), { needBytes: 'all' });
    await service.get(page(2), { needBytes: 'all' });
    await service.status(EXT);
    expect(calls).toHaveLength(3);
  });

  it('are all kept at the default limit', async () => {
    const { calls } = stub(Object.fromEntries(Array.from({ length: 50 }, (_, n) => [page(n), { status: 200, body }])));
    const service = new UrlService({ siteUrl: SITE });
    for (let round = 0; round < 2; round++) for (let n = 0; n < 50; n++) await service.get(page(n), { needBytes: 'all' });
    expect(calls).toHaveLength(50);
  });
});

describe('first hops', () => {
  const A = 'https://site.test/a';
  const A_SLASH = 'https://site.test/a/';

  it('asks without following a redirect, so /a answering 301 is a redirect, not the 200 it leads to', async () => {
    const { calls } = stub({ [A]: { status: 301, headers: { location: '/a/' } } });
    const info = await new UrlService({ siteUrl: SITE }).firstHop(A);
    expect(info).toMatchObject({ status: 301, location: A_SLASH });
    expect(calls).toEqual([expect.objectContaining({ method: 'HEAD', url: A, redirect: 'manual' })]);
  });

  it('reads an answer seen elsewhere, and a redirect walk over seen answers sends nothing', async () => {
    const { calls } = stub();
    const service = new UrlService({ siteUrl: SITE });
    service.recordFirstHop(A, { status: 301, location: A_SLASH });
    service.recordFirstHop(A_SLASH, { status: 200, headers: { 'x-robots-tag': 'noindex' } });
    expect(await service.firstHop(A_SLASH)).toMatchObject({ status: 200, verdict: 'ok', headers: { 'x-robots-tag': 'noindex' } });
    expect(await redirectChain({ url: SITE, urls: service }, A)).toMatchObject({ finalUrl: A_SLASH, statusCode: 200, redirectCount: 1 });
    expect(calls).toEqual([]);
  });

  it('keeps the first answer for a URL, and a failure stays one that could not be verified', async () => {
    stub();
    const service = new UrlService({ siteUrl: SITE });
    service.recordFirstHop(A, { status: 0, failure: 'network' });
    service.recordFirstHop(A, { status: 200 });
    expect(await service.firstHop(A)).toMatchObject({ status: 0, failure: 'network', verdict: 'unknown' });
  });
});

describe('a followed status check answers the first-hop question too', () => {
  const A = 'https://site.test/a';
  const B = 'https://site.test/b';

  /** fetch as the platform does it: a followed redirect ends at the target's URL */
  function stubFollowing(routes: Record<string, { status: number; location?: string }>) {
    const sent: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init: RequestInit) => {
        sent.push(`${init.method} ${input} ${init.redirect}`);
        let url = input;
        let answer = routes[url];
        while (init.redirect === 'follow' && answer.location) answer = routes[(url = answer.location)];
        const response = new Response(null, { status: answer.status, headers: answer.location ? { location: answer.location } : {} });
        Object.defineProperty(response, 'url', { value: url });
        return response;
      })
    );
    return sent;
  }

  it('asks nothing more about a link that does not redirect, whatever its status', async () => {
    const sent = stubFollowing({ [A]: { status: 200 }, [B]: { status: 404 } });
    const service = new UrlService({ siteUrl: SITE });
    await Promise.all([service.status(A), service.status(B)]);
    const before = sent.length;
    expect(await redirectChain({ url: SITE, urls: service }, A)).toMatchObject({ finalUrl: A, statusCode: 200, redirectCount: 0 });
    expect(await service.firstHop(B)).toMatchObject({ status: 404, verdict: 'broken' });
    expect(sent).toHaveLength(before);
  });

  it('still asks a link that redirects for its Location, and knows the target', async () => {
    const sent = stubFollowing({ [A]: { status: 301, location: B }, [B]: { status: 200 } });
    const service = new UrlService({ siteUrl: SITE });
    expect((await service.status(A)).status).toBe(200);
    expect(await redirectChain({ url: SITE, urls: service }, A)).toMatchObject({ finalUrl: B, statusCode: 200, redirectCount: 1 });
    expect(sent).toEqual([`HEAD ${A} follow`, `HEAD ${A} manual`]);
  });

  it('learns nothing from a link that did not answer or came from the link cache', async () => {
    const { calls } = stub({ [A]: 'network' });
    const cache = { get: () => ({ statusCode: 200, isValid: true, finalUrl: EXT }), set: () => {} };
    const service = new UrlService({ siteUrl: SITE, cache });
    await service.status(A);
    const before = calls.length;
    await service.firstHop(A);
    await service.status(EXT); // from the cache, which keeps where the link ends and not its first answer
    await service.firstHop(EXT);
    expect(calls.slice(before).map((c) => c.url)).toContain(A);
    expect(calls.slice(before).map((c) => c.url)).toContain(EXT);
  });
});

describe('originUrl', () => {
  it('gives every page of the site one URL per scheme and host, and leaves other sites alone', () => {
    const service = new UrlService({ siteUrl: 'https://site.test/en/?a=1#top' });
    expect(service.originUrl('https://site.test/p/2')).toBe('https://site.test/en/?a=1');
    expect(service.originUrl('http://site.test/p/3')).toBe('http://site.test/en/?a=1');
    expect(service.originUrl('https://www.site.test/p/4')).toBe('https://www.site.test/en/?a=1');
    expect(service.originUrl('https://other.test/p')).toBe('https://other.test/p');
    expect(new UrlService().originUrl('https://site.test/p')).toBe('https://site.test/p');
  });
});

describe('request shapes', () => {
  it('returns the first response and its location when told not to follow', async () => {
    const { calls } = stub({ [EXT]: { status: 301, headers: { location: '/moved' } } });
    const info = await new UrlService({ siteUrl: SITE }).get(EXT, { method: 'GET', followRedirects: false });
    expect(info.status).toBe(301);
    expect(info.location).toBe('https://other.test/moved');
    expect(calls[0].redirect).toBe('manual');
  });

  it('asks for a byte range and reads the full size from Content-Range', async () => {
    const { calls } = stub({ [EXT]: { status: 206, headers: { 'content-range': 'bytes 0-3/123456' }, body: 'abcd' } });
    const info = await new UrlService({ siteUrl: SITE }).get(EXT, { needBytes: 4 });
    expect(calls[0].headers['Range']).toBe('bytes=0-3');
    expect(new TextDecoder().decode(info.bytes)).toBe('abcd');
    expect(info.contentLength).toBe(123456);
  });
});

describe('limits and rate limits', () => {
  it('never has more requests to one host in flight than the per-host limit', async () => {
    const { peak } = stub({}, 30);
    const service = new UrlService({ siteUrl: SITE, concurrency: 10, perHostConcurrency: 2 });
    await Promise.all(Array.from({ length: 8 }, (_, i) => service.status(`https://other.test/${i}`)));
    expect(peak.value).toBe(2);
  });

  it('waits out a 429 and reports one that never clears as rate-limited, not broken', async () => {
    const { calls } = stub({ [EXT]: { status: 429, headers: { 'retry-after': '0' } } });
    const info = await new UrlService({ siteUrl: SITE }).status(EXT);
    expect(info).toMatchObject({ status: 429, rateLimited: true, verdict: 'blocked' });
    // HEAD fails, GET confirms: two requests per attempt, four attempts
    expect(calls).toHaveLength(8);
  });

  it('tells a domain that does not resolve from one that did not answer', async () => {
    stub({ 'https://gone.test/': 'dns', 'https://flaky.test/': 'network' });
    const service = new UrlService({ siteUrl: SITE });
    expect((await service.status('https://gone.test/')).verdict).toBe('broken');
    expect((await service.status('https://flaky.test/')).verdict).toBe('unknown');
  });
});

describe('the persisted link cache', () => {
  it('does not tell an earlier answer about an address this run may not reach', async () => {
    // `localhost` stands for any name that resolves to a private address
    const PRIVATE = ['http://10.0.0.5/admin', 'http://[::1]/', 'http://localhost:8099/'];
    const cache = tempCache();
    for (const url of PRIVATE) cache.set(url, 200, undefined, url);
    cache.set('http://203.0.114.9/', 200, undefined, 'http://10.0.0.5/admin');
    cache.set('http://203.0.114.9/ok', 200, undefined, 'http://203.0.114.9/ok');
    cache.set('https://no-such-host.invalid/', 200, undefined, 'https://no-such-host.invalid/');
    const { calls } = stub();
    const ask = (policy: NetPolicy, url: string) => runWithNetPolicy(policy, () => new UrlService({ siteUrl: SITE, cache }).status(url));
    const strict: NetPolicy = { blockPrivate: true, allowHosts: new Set() };
    // Asked, so that the policy's refusal is what the run reads (the stub answers in its place)
    for (const url of [...PRIVATE, 'http://203.0.114.9/']) {
      calls.length = 0;
      expect((await ask(strict, url)).cached, url).toBeUndefined();
      expect(calls.map((call) => call.url), url).toContain(url);
    }
    calls.length = 0;
    // A public address, and a name that does not resolve now, keep theirs
    expect((await ask(strict, 'http://203.0.114.9/ok')).cached).toBe(true);
    expect((await ask(strict, 'https://no-such-host.invalid/')).cached).toBe(true);
    // As does a private one the policy lets through
    expect((await ask({ blockPrivate: true, allowHosts: new Set(['localhost:8099']) }, 'http://localhost:8099/')).cached).toBe(true);
    expect((await ask(OPEN_POLICY, 'http://10.0.0.5/admin')).cached).toBe(true);
    expect(calls).toEqual([]);
    cache.close();
  });

  it('answers a settled external status from the cache on the next run', async () => {
    const cache = tempCache();
    const { calls } = stub({ 'https://other.test/gone': 404 });
    await new UrlService({ siteUrl: SITE, cache }).status(EXT);
    await new UrlService({ siteUrl: SITE, cache }).status('https://other.test/gone');
    const before = calls.length;

    const next = new UrlService({ siteUrl: SITE, cache });
    expect(await next.status(EXT)).toMatchObject({ verdict: 'ok', cached: true });
    expect(await next.status('https://other.test/gone')).toMatchObject({ verdict: 'broken', status: 404, cached: true });
    expect(calls.length).toBe(before);
  });

  it('does not persist an outage, a refusal, an internal URL or a shaped request', async () => {
    const cache = tempCache();
    stub({ 'https://down.test/': 502, 'https://nxdomain.test/': 'dns', 'https://walled.test/': 403 });
    const service = new UrlService({ siteUrl: SITE, cache });
    await service.status('https://down.test/');
    await service.status('https://nxdomain.test/');
    await service.status('https://walled.test/');
    await service.status('https://site.test/internal');
    await service.get(EXT, { method: 'GET', headers: { Accept: 'text/markdown' } });
    for (const url of ['https://down.test/', 'https://nxdomain.test/', 'https://walled.test/', 'https://site.test/internal', EXT]) {
      expect(cache.get(url), url).toBeNull();
    }
  });

  it('keeps where a redirecting link ends', async () => {
    const cache = tempCache();
    vi.stubGlobal('fetch', vi.fn(async () => Object.defineProperty(new Response(null, { status: 200 }), 'url', { value: 'https://other.test/new' })));
    await new UrlService({ siteUrl: SITE, cache }).status(EXT);
    expect(await new UrlService({ siteUrl: SITE, cache }).status(EXT)).toMatchObject({ status: 200, finalUrl: 'https://other.test/new', cached: true });
  });

  it('asks again for an entry that does not say where the link ends, then keeps the whole answer', async () => {
    const cache = tempCache();
    const { calls } = stub({ 'https://other.test/gone': 404 });
    cache.set(EXT, 200);
    cache.set('https://other.test/gone', 404);
    const urls = new UrlService({ siteUrl: SITE, cache });
    expect((await urls.status(EXT)).cached).toBeUndefined();
    expect((await urls.status('https://other.test/gone')).cached).toBeUndefined();
    expect(calls).toHaveLength(3); // HEAD each, plus GET confirming the 404
    const next = new UrlService({ siteUrl: SITE, cache });
    expect((await next.status(EXT)).cached).toBe(true);
    expect((await next.status('https://other.test/gone')).cached).toBe(true);
    expect(calls).toHaveLength(3);
  });

  it('asks again under refresh, and stores the fresh answer', async () => {
    const cache = tempCache();
    const { calls } = stub();
    await new UrlService({ siteUrl: SITE, cache }).status(EXT);
    await new UrlService({ siteUrl: SITE, cache, refresh: true }).status(EXT);
    expect(calls).toHaveLength(2);
  });
});

describe('a link cache that fails after it opened', () => {
  it('costs the cache, not the request: a read error is a miss, a write error is skipped', async () => {
    const broken = {
      get: () => {
        throw new Error('SQLITE_BUSY: database is locked');
      },
      set: () => {
        throw new Error('SQLITE_FULL: database or disk is full');
      },
    } as unknown as LinkCache;
    stub({ 'https://other.test/gone': 404 });
    const info = await new UrlService({ siteUrl: SITE, cache: broken }).status('https://other.test/gone');
    expect(info).toMatchObject({ verdict: 'broken', status: 404 });
  });
});

describe('reading a large text body', () => {
  it('reads a sitemap past the page cap when asked for the sitemap limit', async () => {
    const { getText } = await import('./url-service.js');
    const { MAX_PAGE_BYTES, MAX_SITEMAP_BYTES } = await import('./fetch.js');
    const big = `<urlset>${'x'.repeat(MAX_PAGE_BYTES + 1024)}</urlset>`;
    stub({ 'https://site.test/sitemap.xml': { status: 200, body: big } });
    const context = { url: SITE, urls: new UrlService({ siteUrl: SITE }) };
    await expect(getText(context, 'https://site.test/sitemap.xml')).rejects.toThrow(/too-large/);
    const read = await getText(context, 'https://site.test/sitemap.xml', { maxBytes: MAX_SITEMAP_BYTES });
    expect(read.html.length).toBe(big.length);
  });
});

describe('a host that asks for a long pause', () => {
  it('does not hold a shared slot while it waits: another host is still answered', async () => {
    stub({ 'https://slow.test/': { status: 429, headers: { 'retry-after': '60' } } });
    const run = new AbortController();
    const service = new UrlService({ siteUrl: SITE, concurrency: 1, signal: run.signal });
    const slow = service.status('https://slow.test/').catch((error: unknown) => error);
    await new Promise((resolve) => setTimeout(resolve, 50));
    const other = await Promise.race([
      service.status(EXT),
      new Promise((resolve) => setTimeout(() => resolve('blocked'), 3000)),
    ]);
    run.abort();
    expect(other).toMatchObject({ verdict: 'ok' });
    await slow;
  }, 10000);

  it('stops waiting at once when the run is cancelled', async () => {
    stub({ 'https://slow.test/': { status: 429, headers: { 'retry-after': '60' } } });
    const run = new AbortController();
    const service = new UrlService({ siteUrl: SITE, signal: run.signal });
    const slow = service.status('https://slow.test/').then(() => 'answered', (error: unknown) => (error as Error).name);
    await new Promise((resolve) => setTimeout(resolve, 50));
    run.abort();
    const outcome = await Promise.race([slow, new Promise((resolve) => setTimeout(() => resolve('still waiting'), 2000))]);
    expect(outcome).toBe('AuditAbortedError');
  }, 10000);
});

describe('a pause set while a request waits for a shared slot', () => {
  it('is honoured: the waiting request does not reach the host inside the pause', async () => {
    const sent: Array<{ url: string; at: number }> = [];
    let answered429At = 0;
    let first = true;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL): Promise<Response> => {
        const url = typeof input === 'string' ? input : input.toString();
        sent.push({ url, at: Date.now() });
        await new Promise((resolve) => setTimeout(resolve, 20));
        if (url.endsWith('/a') && first) {
          first = false;
          answered429At = Date.now();
          return new Response(null, { status: 429, headers: { 'retry-after': '2' } });
        }
        return new Response('ok', { status: 200 });
      })
    );
    const service = new UrlService({ siteUrl: SITE, concurrency: 1, perHostConcurrency: 2 });
    await Promise.all([service.get('https://slow.test/a', { method: 'GET' }), service.get('https://slow.test/b', { method: 'GET' })]);
    const b = sent.find((call) => call.url.endsWith('/b'))!;
    // gstack-timing-ok: the bound is the host's own Retry-After of 2 s, minus slack
    expect(b.at - answered429At).toBeGreaterThan(1500);
  }, 15000);
});
