/**
 * A status check that follows redirects tells the redirect rules what each
 * URL on the way answered, so they do not ask again. Against real servers:
 * the answers are read from the platform fetch's own handler.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { runWithNetPolicy, type NetPolicy } from './policy.js';
import { redirectChain, UrlService } from './url-service.js';

let server: Server | undefined;
afterEach(() => new Promise<void>((done) => (server ? server.close(() => done()) : done())));

/** `/a` → `/b` → `/end`; `/loop` ↔ `/pool`; `/gone` → a 404; `/nohead` → a page that refuses HEAD */
async function site() {
  const asked: string[] = [];
  const to: Record<string, [number, string]> = {
    '/a': [301, 'b?x=1'],
    '/b?x=1': [302, '/end'],
    '/loop': [302, '/pool'],
    '/pool': [302, '/loop'],
    '/gone': [308, '/missing'],
    '/nohead': [307, '/get-only'],
  };
  server = createServer((request, response) => {
    const path = request.url!;
    asked.push(`${request.method} ${path}`);
    if (to[path]) response.writeHead(to[path][0], { location: to[path][1], 'x-robots-tag': 'noindex' });
    else if (path === '/missing') response.writeHead(404);
    else if (path === '/get-only' && request.method === 'HEAD') response.writeHead(405);
    else response.writeHead(200, { 'content-type': 'text/html' });
    response.end();
  });
  await new Promise<void>((done) => server!.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;
  const origin = `http://127.0.0.1:${port}`;
  const policy: NetPolicy = { blockPrivate: true, allowHosts: new Set([`127.0.0.1:${port}`]) };
  return { origin, asked, run: <T>(fn: () => Promise<T>) => runWithNetPolicy(policy, fn) };
}

describe('a status check that follows redirects', () => {
  it.each(['/a', '/gone', '/nohead', '/end'])('leaves nothing for a walk of %s to ask, which reads what it would have been told', async (path) => {
    const { origin, asked, run } = await site();
    const url = origin + path;
    const alone = await run(() => redirectChain({ url: origin, urls: new UrlService({ siteUrl: origin }) }, url));
    const firstAlone = await run(() => new UrlService({ siteUrl: origin }).firstHop(url));

    const urls = new UrlService({ siteUrl: origin });
    await run(() => urls.status(url));
    const before = asked.length;
    expect(await run(() => redirectChain({ url: origin, urls }, url))).toEqual(alone);
    expect(await run(() => urls.firstHop(url))).toEqual(firstAlone);
    expect(asked.slice(before)).toEqual([]);
  });

  it('finds a loop the same way', async () => {
    const { origin, asked, run } = await site();
    const urls = new UrlService({ siteUrl: origin });
    expect(await run(() => urls.status(`${origin}/loop`))).toMatchObject({ status: 0, verdict: 'unknown' });
    const before = asked.length;
    expect(await run(() => redirectChain({ url: origin, urls }, `${origin}/loop`))).toMatchObject({ loop: true, redirectCount: 2 });
    expect(asked.length).toBe(before);
  });

  it.each([['/a', 301], ['/nohead', 307], ['/gone', 308], ['/end', undefined]])('says what %s itself answered, not what the hops after it did', async (path, redirectStatus) => {
    const { origin, run } = await site();
    const info = await run(() => new UrlService({ siteUrl: origin }).status(origin + path));
    expect(info.redirectStatus).toBe(redirectStatus);
  });

  it('keeps that answer in the link cache, for the next run', async () => {
    const { origin, asked, run } = await site();
    const rows = new Map<string, { statusCode: number; isValid: boolean; finalUrl?: string; redirectStatus?: number }>();
    const cache = {
      get: (url: string) => rows.get(url) ?? null,
      set: (url: string, statusCode: number, _error?: string, finalUrl?: string, redirectStatus?: number) => void rows.set(url, { statusCode, isValid: true, finalUrl, redirectStatus }),
    };
    const status = () => run(() => new UrlService({ siteUrl: 'https://example.com', cache }).status(`${origin}/a`));
    await status();
    const before = asked.length;
    expect(await status()).toMatchObject({ cached: true, redirectStatus: 301 });
    expect(asked.length).toBe(before);
  });

  it('changes nothing in its own answer', async () => {
    const { origin, run } = await site();
    const info = await run(() => new UrlService({ siteUrl: origin }).status(`${origin}/a`));
    expect(info).toMatchObject({ url: `${origin}/a`, status: 200, finalUrl: `${origin}/end`, verdict: 'ok' });
    expect(info.location).toBeUndefined();
  });
});
