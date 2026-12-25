/**
 * Every image of a crawl is asked about once, whatever its place on the page,
 * at the crawl's pace, and an image nobody asked about never reads as fine.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Auditor, type AuditorOptions } from '../auditor.js';
import { UrlService } from '../net/url-service.js';
import type { AuditResult } from '../types.js';
import { checkImages, pageImages } from './image-checks.js';

let server: http.Server;
let base: string;
let asked: Array<{ method: string; path: string; at: number }>;
/** Answers for image paths; anything else under /img/ is a 1 KB image */
let answers: Record<string, { status?: number; bytes?: number; headStatus?: number }>;
let pages: Record<string, string>;

const img = (n: number | string) => `<img src="/img/${n}.png" alt="Picture ${n}">`;
const many = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => img(from + i)).join('');
const html = (body: string) =>
  `<!doctype html><html lang="en"><head><title>A page of pictures</title></head><body><main><h1>Pictures</h1><p>${'Words about the pictures. '.repeat(30)}</p>${body}</main></body></html>`;

beforeEach(async () => {
  asked = [];
  answers = {};
  pages = {};
  server = http.createServer((req, res) => {
    const path = req.url ?? '/';
    asked.push({ method: req.method!, path, at: Date.now() });
    if (pages[path]) return void res.writeHead(200, { 'content-type': 'text/html' }).end(html(pages[path]!));
    if (!path.startsWith('/img/')) return void res.writeHead(404).end();
    const { status = 200, bytes = 1024, headStatus } = answers[path] ?? {};
    res.writeHead(req.method === 'HEAD' ? (headStatus ?? status) : status, { 'content-type': 'image/png', 'content-length': bytes });
    res.end(req.method === 'HEAD' ? undefined : Buffer.alloc(bytes));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await new Promise((done) => server.close(done));
});

const audit = (options: AuditorOptions = {}) => new Auditor({ categories: ['images'], ...options });
const verdict = (result: AuditResult, ruleId: string, path = '/') => {
  const category = result.categoryResults.find((c) => c.categoryId === 'images')!;
  return category.results.find((r) => r.ruleId === ruleId && new URL(String(r.details?.pageUrl)).pathname === path);
};
const imageRequests = () => asked.filter((r) => r.path.startsWith('/img/'));

describe('images past the first 20 of a page', () => {
  it('finds a broken image and a heavy one there', async () => {
    pages['/'] = many(1, 30);
    answers['/img/24.png'] = { status: 400 };
    answers['/img/28.png'] = { bytes: 300 * 1024 };
    const result = await audit().audit(`${base}/`);
    expect(verdict(result, 'images-broken')).toMatchObject({ status: 'fail', details: { brokenCount: 1, checkedCount: 30, brokenImages: [{ src: `${base}/img/24.png`, status: 400 }] } });
    expect(verdict(result, 'images-size')).toMatchObject({ status: 'warn', details: { oversizedCount: 1, largestBytes: 300 * 1024 } });
    expect(verdict(result, 'images-responsive')).toMatchObject({ status: 'warn', details: { images: [{ src: `${base}/img/28.png`, sizeKB: 300 }] } });
  });

  it('asks once for an image every page shows, with GET only where HEAD failed', async () => {
    const links = '<a href="/a">A</a><a href="/b">B</a>';
    pages['/'] = links + many(1, 25);
    pages['/a'] = links + many(1, 25) + img('only-a');
    pages['/b'] = links + many(1, 25);
    answers['/img/3.png'] = { headStatus: 405 };
    const result = await audit().auditWithCrawl(`${base}/`, 3, 2);
    expect(result.crawledPages).toBe(3);
    expect(imageRequests().filter((r) => r.method === 'HEAD')).toHaveLength(26);
    expect(imageRequests().filter((r) => r.method === 'GET').map((r) => r.path)).toEqual(['/img/3.png']);
    const phases = (result.extras?.['crawl'] as { phases: Record<string, { requests: number }> }).phases;
    expect(phases['imageChecks']!.requests).toBe(27);
    expect(verdict(result, 'images-broken', '/a')).toBeUndefined();
  });

  it('says how many it did not reach, and does not pass the page', async () => {
    pages['/'] = many(1, 40);
    const limited = await audit({ ruleOptions: { 'images-broken': { max_urls: 5 } } }).audit(`${base}/`);
    expect(imageRequests()).toHaveLength(25);
    for (const id of ['images-broken', 'images-size', 'images-responsive']) expect(verdict(limited, id), id).toMatchObject({ status: 'not-measured' });
    expect(verdict(limited, 'images-broken')!.message).toBe('15 of 40 image(s) were not checked (request budget); the 25 checked load');

    asked = [];
    const perPage = await audit({ ruleOptions: { 'images-broken': { max_per_page: 30 } } }).audit(`${base}/`);
    expect(imageRequests()).toHaveLength(30);
    expect(verdict(perPage, 'images-broken')).toMatchObject({ status: 'not-measured', details: { notCheckedCount: 10 } });
  });

  it('still fails a page whose broken image was found before the budget ended', async () => {
    pages['/'] = many(1, 40);
    answers['/img/2.png'] = { status: 404 };
    const result = await audit({ ruleOptions: { 'images-broken': { max_urls: 0 } } }).audit(`${base}/`);
    expect(verdict(result, 'images-broken')).toMatchObject({ status: 'fail', details: { brokenCount: 1, notCheckedCount: 20 } });
  });

  it('spaces them like page requests, and stops when the crawl has no time left', async () => {
    pages['/'] = many(1, 26);
    await audit({ perHostDelayMs: 60 }).auditWithCrawl(`${base}/`, 1, 1);
    const extra = imageRequests().slice(20).map((r) => r.at);
    expect(extra).toHaveLength(6);
    expect(extra[5]! - extra[0]!).toBeGreaterThanOrEqual(5 * 60 - 30);

    asked = [];
    const result = await audit({ perHostDelayMs: 60, maxDurationMs: 1 }).auditWithCrawl(`${base}/`, 1, 1).catch(() => null);
    expect(imageRequests().length).toBeLessThanOrEqual(20);
    if (result) expect(verdict(result, 'images-broken')?.status).not.toBe('pass');
  });
});

describe('what an image answer means', () => {
  const service = (cache?: ConstructorParameters<typeof UrlService>[0]) => new UrlService({ siteUrl: 'https://example.com/', backoffBaseMs: 1, ...cache });
  const budget = { maxPerPage: 200, maxUrls: 100, budgetMs: 5000 };

  it('counts a refusal as not verified and a dead host as broken', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      if (String(input).includes('gone.test')) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
      return new Response(null, { status: String(input).includes('private') ? 403 : 200, headers: { 'content-length': '10' } });
    }));
    const images = ['https://example.com/a.png', 'https://example.com/private.png', 'https://gone.test/b.png', 'data:image/png;base64,AA'].map((src) => ({ src }));
    const page = pageImages(await checkImages(service(), [{ images }], budget), images);
    expect(page).toMatchObject({ total: 3, checked: 2, unverified: 1, notChecked: 0 });
    expect(page.broken.map((info) => info.url)).toEqual(['https://gone.test/b.png']);
  });

  it('learns the size of an image the link cache already knows loads', async () => {
    const cache = { get: () => ({ statusCode: 200, isValid: true }), set: () => {} };
    const requests: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init?: RequestInit) => {
      requests.push(`${init?.method} ${String(input)}`);
      return new Response(null, { status: 200, headers: { 'content-length': '400000' } });
    }));
    const images = [{ src: 'https://cdn.test/hero.jpg' }];
    const page = pageImages(await checkImages(service({ cache }), [{ images }], budget), images);
    expect(requests).toEqual(['HEAD https://cdn.test/hero.jpg']);
    expect([...page.sizes.values()]).toEqual([400000]);
  });

  it('asks only for the first 20 once the run is out of time', async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', fetch);
    const images = Array.from({ length: 30 }, (_, i) => ({ src: `https://cdn.test/${i}.png` }));
    const check = await checkImages(service(), [{ images }], { ...budget, deadline: Date.now() - 1 });
    expect(fetch).toHaveBeenCalledTimes(20);
    expect(check.notChecked.size).toBe(10);
  });

  it('leaves alone a host that keeps rate-limiting', async () => {
    const requests: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      requests.push(String(input));
      return new Response(null, { status: 429, headers: { 'retry-after': '0' } });
    }));
    const images = Array.from({ length: 60 }, (_, i) => ({ src: `https://cdn.test/${i}.png` }));
    const check = await checkImages(service(), [{ images }], budget);
    expect(new Set(requests).size).toBe(20);
    expect(pageImages(check, images)).toMatchObject({ checked: 0, unverified: 20, notChecked: 40 });
  });

  it('stops with the run, without an unhandled rejection', async () => {
    const run = new AbortController();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 200 })));
    const images = Array.from({ length: 60 }, (_, i) => ({ src: `https://cdn.test/${i}.png` }));
    const pending = checkImages(service({ signal: run.signal }), [{ images }], { ...budget, hostDelayMs: 20, signal: run.signal });
    setTimeout(() => run.abort(), 60);
    await expect(pending).rejects.toMatchObject({ name: 'AuditAbortedError' });
  });
});
