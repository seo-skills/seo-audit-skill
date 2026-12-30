/**
 * Every image of a crawl is asked about once, whatever its place on the page,
 * at the crawl's pace, and an image nobody asked about never reads as fine.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Auditor, type AuditorOptions } from '../audit/auditor.js';
import { CLOCK_MS, aheadOfSlot } from '../net/test-spacing.js';
import { UrlService, type UrlInfo } from '../net/url-service.js';
import type { AuditResult } from '../types.js';
import { EarlyImageChecks, checkImages, pageImages } from './image-checks.js';

let server: http.Server;
let base: string;
let asked: Array<{ method: string; path: string; at: number }>;
/** Answers for image paths; anything else under /img/ is a 1 KB image */
let answers: Record<string, { status?: number; bytes?: number; headStatus?: number; unstated?: true | 'head' }>;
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
    const { status = 200, bytes = 1024, headStatus, unstated } = answers[path] ?? {};
    res.writeHead(req.method === 'HEAD' ? (headStatus ?? status) : status, { 'content-type': 'image/png', ...(unstated !== true && !(unstated && req.method === 'HEAD') && { 'content-length': bytes }) });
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
    expect(verdict(limited, 'images-broken')!.message).toBe('15 of 40 images were not checked (request budget); the 25 checked load');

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
    // Between the first 20 and after them, but never close to one another
    const extra = imageRequests().filter((r) => Number(r.path.match(/\d+/)![0]) > 20).map((r) => r.at);
    expect(extra).toHaveLength(6);
    expect(aheadOfSlot(imageRequests()[0]!.at, extra, 60)).toBeLessThanOrEqual(CLOCK_MS);

    asked = [];
    const result = await audit({ perHostDelayMs: 60, maxDurationMs: 1 }).auditWithCrawl(`${base}/`, 1, 1).catch(() => null);
    expect(imageRequests().length).toBeLessThanOrEqual(20);
    if (result) expect(verdict(result, 'images-broken')?.status).not.toBe('pass');
  });
});

describe('a file screens load in place of src', () => {
  const listed = (n: number) => `<img src="/img/${n}.png" sizes="200px" srcset="/img/${n}-s.png 800w, /img/${n}.png 3840w" alt="Picture ${n}">`;

  it('costs one request, once a run', async () => {
    pages['/'] = `${listed(1)}${listed(2)}${many(3, 29)}${listed(30)}<a href="/b">Next</a>`;
    pages['/b'] = listed(1);
    for (const n of [1, 30]) answers[`/img/${n}.png`] = { bytes: 300 * 1024 };
    answers['/img/30-s.png'] = { bytes: 250 * 1024 };
    const result = await audit().auditWithCrawl(`${base}/`, 2, 1);
    expect(imageRequests().map((r) => r.path).filter((path) => path.includes('-s')).sort()).toEqual(['/img/1-s.png', '/img/2-s.png', '/img/30-s.png']);
    expect(verdict(result, 'images-size')).toMatchObject({ status: 'warn', details: { oversizedCount: 1, images: [{ src: `${base}/img/30-s.png`, sizeKB: 250 }] } });
    expect(verdict(result, 'images-size', '/b')).toBeUndefined();
  });

  it('is asked for among the first 20 whatever the budget, and otherwise within it', async () => {
    pages['/'] = `${listed(1)}${many(2, 20)}`;
    answers['/img/1.png'] = { bytes: 300 * 1024 };
    const result = await audit({ ruleOptions: { 'images-broken': { max_urls: 0, max_seconds: 0 } } }).auditWithCrawl(`${base}/`, 1, 1);
    expect(imageRequests()).toHaveLength(21);
    expect(verdict(result, 'images-size')).toBeUndefined();
  });

  it('asks for the narrower ones only when src is heavy and the widest is not', async () => {
    const art = (n: number) => `<img src="/img/${n}.png" sizes="(max-width: 600px) 100vw, 200px" srcset="/img/${n}-s.png 800w, /img/${n}-m.png 1300w, /img/${n}.png 3840w" alt="Picture ${n}">`;
    pages['/'] = art(1) + art(2) + art(3);
    for (const n of [2, 3]) answers[`/img/${n}.png`] = { bytes: 900 * 1024 };
    answers['/img/2-s.png'] = { bytes: 700 * 1024 };
    answers['/img/3-m.png'] = { bytes: 300 * 1024 };
    const result = await audit().audit(`${base}/`);
    expect(imageRequests().map((r) => r.path).filter((path) => /-/.test(path)).sort()).toEqual(['/img/1-m.png', '/img/2-m.png', '/img/2-s.png', '/img/3-m.png']);
    expect(verdict(result, 'images-size')).toMatchObject({ details: { images: [{ src: `${base}/img/2-s.png` }, { src: `${base}/img/3-m.png` }] } });
  });

  it('is not asked for when the rules that read it are off, and their verdicts are the ones of a full run', async () => {
    const art = `<img src="/img/1.png" sizes="(max-width: 600px) 100vw, 200px" srcset="/img/1-s.png 800w, /img/1-m.png 1300w, /img/1.png 3840w" alt="Picture 1">`;
    pages['/'] = `${art}${listed(2)}${img(3)}<a href="/b">Next</a>`;
    pages['/b'] = `${listed(2)}${img(4)}`;
    answers['/img/1.png'] = { bytes: 900 * 1024 };
    answers['/img/2-s.png'] = { status: 404 };
    answers['/img/3.png'] = { bytes: 150 * 1024 };
    const run = async (enableRules?: string[]) => {
      asked = [];
      const result = await audit({ ...(enableRules && { enableRules }) }).auditWithCrawl(`${base}/`, 2, 1);
      return { result, files: [...new Set(imageRequests().map((r) => r.path))].filter((path) => path.includes('-')).sort() };
    };
    const full = await run();
    expect(full.files).toEqual(['/img/1-m.png', '/img/1-s.png', '/img/2-s.png']);
    for (const [id, files] of [['images-size', full.files], ['images-broken', full.files], ['images-responsive', []]] as const) {
      const alone = await run([id]);
      expect(alone.files, id).toEqual(files);
      const rows = (result: AuditResult) => result.categoryResults.flatMap((c) => [...c.results.filter((r) => r.ruleId === id), ...(c.rules ?? []).filter((r) => r.ruleId === id)]);
      expect(rows(alone.result).length, id).toBeGreaterThan(0);
      expect(rows(alone.result), id).toEqual(rows(full.result));
    }
  });

  it('is one request however many pages show it, whatever each place says of it', async () => {
    const next = (n: number, w: number) => `/img/_next/image?url=%2F${n}.png&w=${w}&q=75`;
    const optimized = (n: number, w: number) => `<img src="${next(n, 3840).replace(/&/g, '&amp;')}" srcset="${[w, 3840].map((x) => `${next(n, x).replace(/&/g, '&amp;')} ${x}w`).join(', ')}" sizes="100px" alt="Picture ${n}">`;
    const names = Array.from({ length: 30 }, (_, i) => `/p${i}`);
    pages['/'] = names.map((name) => `<a href="${name}">${name}</a>`).join('') + optimized(1, 640) + optimized(2, 640);
    // The same source at another width is another file: a narrower one can be the heavy one
    for (const name of names) pages[name] = optimized(1, 640) + optimized(2, name === '/p7' ? 828 : 640);
    answers[next(2, 828)] = { bytes: 260 * 1024 };
    const result = await audit({ perHostDelayMs: 1 }).auditWithCrawl(`${base}/`, 31, 2);
    expect(result.crawledPages).toBe(31);
    expect(imageRequests().map((r) => r.path).sort()).toEqual([next(1, 3840), next(1, 640), next(2, 3840), next(2, 640), next(2, 828)].sort());
    expect(verdict(result, 'images-size')).toBeUndefined();
    expect(verdict(result, 'images-size', '/p7')).toMatchObject({ status: 'warn', details: { largestBytes: 260 * 1024 } });
  });

  it('is asked behind a light src too: it can be gone, heavy, or state no size, and its bytes are stored', async () => {
    pages['/'] = `${listed(1)}<a href="/b">B</a><a href="/c">C</a><a href="/d">D</a>`;
    pages['/b'] = listed(2);
    pages['/c'] = listed(3);
    pages['/d'] = listed(4);
    // Each src is 1 KB
    answers['/img/1-s.png'] = { bytes: 300 * 1024 };
    answers['/img/2-s.png'] = { status: 404 };
    answers['/img/3-s.png'] = { bytes: 2048 };
    answers['/img/4-s.png'] = { unstated: true };
    const result = await audit({ perHostDelayMs: 1, includePassed: true }).auditWithCrawl(`${base}/`, 4, 2);
    expect(verdict(result, 'images-size')).toMatchObject({ status: 'warn', details: { largestBytes: 300 * 1024, images: [{ src: `${base}/img/1-s.png`, loadedFor: `${base}/img/1.png` }] } });
    expect(verdict(result, 'images-broken', '/b')).toMatchObject({ status: 'fail', details: { brokenImages: [{ src: `${base}/img/2-s.png` }] } });
    expect(verdict(result, 'images-size', '/c')).toMatchObject({ status: 'pass', details: { largestBytes: 2048, statedBytes: 2048 } });
    expect(verdict(result, 'images-size', '/d')).toMatchObject({ status: 'not-measured', details: { sizeNotStatedCount: 1 } });
  });

  it('is asked after every image itself; past the budget src is judged, and the result says so', async () => {
    pages['/'] = many(1, 20) + listed(21) + listed(22);
    const result = await audit({ ruleOptions: { 'images-broken': { max_urls: 3 } } }).audit(`${base}/`);
    const asked = new Set(imageRequests().map((r) => r.path));
    expect(['/img/21.png', '/img/22.png', '/img/21-s.png', '/img/22-s.png'].map((path) => asked.has(path))).toEqual([true, true, true, false]);
    expect(verdict(result, 'images-broken')).toBeUndefined();
    expect(verdict(result, 'images-size')).toBeUndefined();
    const passed = (id: string) => result.categoryResults.flatMap((c) => c.rules ?? []).find((rule) => rule.ruleId === id)?.passSample;
    expect(passed('images-broken')).toMatchObject({ message: expect.stringContaining('for 1 only src was checked'), details: { loadedNotCheckedCount: 1, notCheckedCount: 0 } });
    expect(passed('images-size')).toMatchObject({ message: expect.stringContaining('for 1 only src was weighed'), details: { loadedNotCheckedCount: 1 } });
  });

  it('says which narrower files it did not look at, reports one it knows is gone, and never that no size was stated when src has one', async () => {
    const art = `<img src="/img/1.png" sizes="(max-width: 600px) 100vw, 200px" srcset="/img/1-s.png 800w, /img/1-m.png 1300w, /img/1.png 3840w" alt="Picture 1">`;
    pages['/'] = art;
    const passed = async (id: string) => (await audit().audit(`${base}/`)).categoryResults.flatMap((c) => c.rules ?? []).find((rule) => rule.ruleId === id)?.passSample;
    for (const id of ['images-size', 'images-broken']) expect(await passed(id), id).toMatchObject({ message: expect.stringContaining('for 1 the narrower files'), details: { narrowerNotCheckedCount: 1 } });
    // A heavy src has them asked for
    answers['/img/1.png'] = { bytes: 900 * 1024 };
    answers['/img/1-s.png'] = { status: 404 };
    expect(verdict(await audit().audit(`${base}/`), 'images-broken')).toMatchObject({ status: 'fail', details: { brokenImages: [{ src: `${base}/img/1-s.png` }] } });

    pages['/'] = listed(2);
    answers['/img/2-s.png'] = { unstated: true };
    expect(verdict(await audit().audit(`${base}/`), 'images-size')).toMatchObject({ status: 'not-measured', message: 'The server states no size for the file screens load for 1 of 1 image' });
  });

  it('leaves the weight open where src is heavy, no screen loads it and time ran out before that file', () => {
    const image = { src: 'https://cdn.test/1.png', loaded: ['https://cdn.test/1-s.png'] };
    const read = (bytes: number) =>
      pageImages({ results: new Map([[image.src, { url: image.src, status: 200, verdict: 'ok', contentLength: bytes } as UrlInfo]]), notChecked: new Set(image.loaded) }, [image]);
    expect(read(300 * 1024)).toMatchObject({ checked: 1, notChecked: 0, sizeNotChecked: 1, loadedNotChecked: 1, sizes: new Map() });
    expect(read(90 * 1024)).toMatchObject({ checked: 1, notChecked: 0, sizeNotChecked: 0, loadedNotChecked: 1, sizes: new Map([[image.src, 90 * 1024]]) });
  });

  it('waits for the images themselves while a crawl fetches its pages, and takes half the budget at most', async () => {
    const order: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      order.push(new URL(String(input)).pathname);
      return new Response(null, { status: 200 });
    }));
    const plain = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => ({ src: `https://cdn.test/${from + i}.png` }));
    const other = (n: number) => ({ src: `https://cdn.test/${n}.png`, loaded: [`https://cdn.test/${n}-s.png`] });
    const early = async (maxUrls: number, page: Array<{ src: string; loaded?: string[] }>) => {
      order.length = 0;
      const checks = new EarlyImageChecks(new UrlService({ siteUrl: 'https://example.com/' }), { maxPerPage: 200, maxUrls });
      checks.add(page);
      await vi.waitFor(() => expect((checks as unknown as { running: Set<unknown> }).running.size).toBe(0));
      await checks.finish();
      return order.filter((path) => Number(path.match(/\d+/)![0]) > 20);
    };
    const page = [...plain(1, 20), other(21), other(22), ...plain(23, 24)];
    expect((await early(100, page)).slice(0, 4).sort()).toEqual(['/21.png', '/22.png', '/23.png', '/24.png']);
    expect((await early(100, page)).slice(4).sort()).toEqual(['/21-s.png', '/22-s.png']);
    expect(await early(8, page)).toHaveLength(4);
    expect(await early(3, page)).toHaveLength(3);
  });

  it('is reported when it is gone', async () => {
    pages['/'] = listed(1);
    answers['/img/1-s.png'] = { status: 404 };
    expect(verdict(await audit().audit(`${base}/`), 'images-broken')).toMatchObject({ status: 'fail', details: { brokenImages: [{ src: `${base}/img/1-s.png`, status: 404 }] } });
  });
});

describe('a size HEAD does not state', () => {
  const gets = () => imageRequests().filter((r) => r.method === 'GET').map((r) => r.path);

  it('is asked for once with GET, whatever number of pages show the image', async () => {
    pages['/'] = `<a href="/b">B</a>${img(1)}${img(2)}${img(3)}`;
    pages['/b'] = img(1) + img(2) + img(3);
    answers['/img/1.png'] = { unstated: 'head', bytes: 300 * 1024 };
    answers['/img/2.png'] = { unstated: 'head', bytes: 2048 };
    const result = await audit().auditWithCrawl(`${base}/`, 2, 1);
    expect(gets().sort()).toEqual(['/img/1.png', '/img/2.png']);
    for (const path of ['/', '/b']) {
      expect(verdict(result, 'images-size', path)).toMatchObject({ status: 'warn', details: { measuredImages: 3, largestBytes: 300 * 1024 } });
      expect(verdict(result, 'images-responsive', path)).toMatchObject({ status: 'warn', details: { images: [{ src: `${base}/img/1.png`, sizeKB: 300 }] } });
      // 2 KB is not worth converting: only known with its size
      expect(verdict(result, 'images-modern-format', path)).toMatchObject({ details: { legacyImageCount: 1, smallLegacyCount: 2 } });
    }
    const phases = (result.extras?.['crawl'] as { phases: Record<string, { requests: number }> }).phases;
    expect(phases['imageChecks']!.requests).toBe(5);
  });

  it('is said not to be stated only when GET states none either', async () => {
    pages['/'] = img(1);
    answers['/img/1.png'] = { unstated: true };
    const result = await audit().audit(`${base}/`);
    expect(gets()).toEqual(['/img/1.png']);
    expect(verdict(result, 'images-size')).toMatchObject({ status: 'not-measured', message: 'No image server stated a file size' });
    expect(verdict(result, 'images-responsive')).toMatchObject({ status: 'not-measured' });
  });

  it('is asked for after every other check and within the budget, which the result says', async () => {
    pages['/'] = img(1) + img(2);
    answers['/img/1.png'] = { unstated: 'head' };
    const result = await audit({ includePassed: true, ruleOptions: { 'images-broken': { max_seconds: 0 } } }).auditWithCrawl(`${base}/`, 1, 1);
    expect(gets()).toEqual([]);
    expect(verdict(result, 'images-size')).toMatchObject({ status: 'pass', message: expect.stringContaining('for 1 the answer to HEAD states none'), details: { sizeNotAskedCount: 1 } });

    pages['/'] = img(1);
    const alone = await audit({ ruleOptions: { 'images-broken': { max_seconds: 0 } } }).auditWithCrawl(`${base}/`, 1, 1);
    expect(verdict(alone, 'images-size')).toMatchObject({ status: 'not-measured', message: expect.stringMatching(/^No image file size is known; for 1 /) });
  });

  it('is spaced like page requests, and not asked of a host that refuses', async () => {
    pages['/'] = many(1, 5);
    for (let n = 1; n <= 5; n++) answers[`/img/${n}.png`] = { unstated: 'head' };
    await audit({ perHostDelayMs: 60 }).auditWithCrawl(`${base}/`, 1, 1);
    const times = imageRequests().filter((r) => r.method === 'GET').map((r) => r.at);
    expect(times).toHaveLength(5);
    expect(aheadOfSlot(times[0]!, times, 60)).toBeLessThanOrEqual(CLOCK_MS);

    const requests: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_: unknown, init?: RequestInit) => {
      requests.push(init!.method!);
      return new Response(null, init!.method === 'HEAD' ? { status: 200 } : { status: 429, headers: { 'retry-after': '0' } });
    }));
    const images = Array.from({ length: 12 }, (_, i) => ({ src: `https://cdn.test/${i}.png` }));
    const check = await checkImages(new UrlService({ siteUrl: 'https://example.com/', backoffBaseMs: 1, perHostConcurrency: 1 }), [{ images }], { maxPerPage: 200, maxUrls: 100, budgetMs: 5000, hostDelayMs: 20 });
    expect(pageImages(check, images)).toMatchObject({ checked: 12, unverified: 0, unsized: 12, sizeNotAsked: 12 });
    expect(requests.filter((method) => method === 'GET').length).toBeLessThan(12);
  });

  it('has the narrower files asked for when GET says src is heavy and no screen loads it', async () => {
    pages['/'] = `<img src="/img/1.png" sizes="(max-width: 600px) 100vw, 200px" srcset="/img/1-s.png 800w, /img/1-m.png 1300w, /img/1.png 3840w" alt="Picture 1">`;
    answers['/img/1.png'] = { unstated: 'head', bytes: 900 * 1024 };
    answers['/img/1-s.png'] = { unstated: 'head', bytes: 700 * 1024 };
    const result = await audit().audit(`${base}/`);
    expect(verdict(result, 'images-size')).toMatchObject({ status: 'warn', details: { images: [{ src: `${base}/img/1-s.png`, sizeKB: 700 }] } });
  });
});

describe('the images past the first 20 in time', () => {
  it('uses the turns between the first ones, within the same request slots', async () => {
    let inFlight = 0;
    let most = 0;
    const order: number[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      order.push(Number(String(input).match(/(\d+)\.png/)![1]));
      most = Math.max(most, ++inFlight);
      await new Promise((done) => setTimeout(done, 5));
      inFlight--;
      return new Response(null, { status: 200 });
    }));
    // 10 pages of 20 images each, and one of them with 130 more
    const pagesOf = Array.from({ length: 10 }, (_, p) => ({ images: Array.from({ length: p === 0 ? 150 : 20 }, (_, i) => ({ src: `https://cdn.test/${p * 1000 + i}.png` })) }));
    const urls = new UrlService({ siteUrl: 'https://example.com/' });
    const check = await checkImages(urls, pagesOf, { maxPerPage: 200, maxUrls: 100, budgetMs: 1, hostDelayMs: 10 });
    expect(most).toBe(2);
    const between = order.filter((n) => n >= 20 && n < 150).length;
    expect(between).toBeGreaterThanOrEqual(5);
    // The budget of 1 ms after the first ones leaves the others
    expect(check.notChecked.size).toBeGreaterThan(0);
    expect(check.results.size + check.notChecked.size).toBe(330);
  });
});

describe('the images past the first 20 under a budget', () => {
  const pics = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => ({ src: `https://cdn.test/${from + i}.png` }));
  const stub = () => {
    const order: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      order.push(new URL(String(input)).pathname.slice(1, -4));
      await new Promise((done) => setTimeout(done, 2));
      return new Response(null, { status: 200, headers: { 'content-length': '10' } });
    }));
    return order;
  };

  it('settles as many pages as it can: of images shown alike, first those of the page that waits for the fewest', async () => {
    stub();
    const pagesOf = [[...pics(1, 20), ...pics(100, 104)], [...pics(1, 20), ...pics(200, 201)], [...pics(1, 20), ...pics(300, 300)], [...pics(1, 20), ...pics(400, 401), ...pics(500, 500)], [...pics(1, 20), ...pics(500, 500)]].map((images) => ({ images }));
    const check = await checkImages(new UrlService({ siteUrl: 'https://example.com/' }), pagesOf, { maxPerPage: 200, maxUrls: 4, budgetMs: 5000 });
    // 500 is on two pages; then the page missing one image, then the one missing two
    expect(pagesOf.map(({ images }) => pageImages(check, images).notChecked)).toEqual([5, 0, 0, 2, 0]);
  });

  const listed = (from: number, to: number) => pics(from, to).map(({ src }) => ({ src, loaded: [src.replace('.png', '-s.png')] }));
  const checkOf = (images: ReadonlyArray<{ src: string; loaded?: string[] }>, limits: { maxUrls: number; budgetMs: number; hostDelayMs?: number }) =>
    checkImages(new UrlService({ siteUrl: 'https://example.com/' }), [{ images }], { maxPerPage: 200, ...limits });

  it('asks for no file behind the first 20 outside it, but for one behind a heavy src no screen loads, and says so', async () => {
    const order = stub();
    const images = listed(1, 40);
    const none = await checkOf(images, { maxUrls: 0, budgetMs: 0 });
    expect(order).toHaveLength(20);
    expect(pageImages(none, images)).toMatchObject({ checked: 20, notChecked: 20, loadedNotChecked: 20 });
    // The images first, then the files behind them, as far as it goes
    order.length = 0;
    const some = await checkOf(images, { maxUrls: 30, budgetMs: 5000 });
    expect(order).toHaveLength(50);
    expect(pageImages(some, images)).toMatchObject({ checked: 40, notChecked: 0, loadedNotChecked: 30 });
    order.length = 0;
    expect(pageImages(await checkOf(images, { maxUrls: 100, budgetMs: 5000 }), images)).toMatchObject({ checked: 40, loadedNotChecked: 0 });
    expect(order).toHaveLength(80);
  });

  it('puts the file behind an image of many pages before an image of one', async () => {
    const order = stub();
    const pagesOf = [[...listed(1, 1), ...pics(2, 20), ...pics(100, 103)], [...listed(1, 1), ...pics(2, 20)]].map((images) => ({ images }));
    await checkImages(new UrlService({ siteUrl: 'https://example.com/' }), pagesOf, { maxPerPage: 200, maxUrls: 1, budgetMs: 5000 });
    expect(order.filter((name) => name.includes('-') || Number(name) > 20)).toEqual(['1-s']);
  });

  it('gives a spaced host a third of its turns for the others while the first ones are asked', async () => {
    const order = stub();
    const pagesOf = Array.from({ length: 5 }, (_, p) => ({ images: [...pics(p * 100 + 1, p * 100 + 20), ...pics(1000 + p * 100, 1059 + p * 100)] }));
    await checkImages(new UrlService({ siteUrl: 'https://example.com/' }), pagesOf, { maxPerPage: 200, maxUrls: 1000, budgetMs: 1, hostDelayMs: 1 });
    const last = order.length - 1 - [...order].reverse().findIndex((name) => Number(name) < 1000);
    // One lane among the eight of the first ones would get about 12
    expect(order.slice(0, last).filter((name) => Number(name) >= 1000).length).toBeGreaterThanOrEqual(25);
  });
});

describe('a crawl whose images are on another host', () => {
  let cdn: http.Server;
  let cdnBase: string;
  let cdnAsked: Array<{ path: string; at: number; inFlight: number }>;
  let cdnReady: () => Promise<void>;
  beforeEach(async () => {
    cdnAsked = [];
    cdnReady = async () => {};
    let inFlight = 0;
    cdn = http.createServer((req, res) => {
      cdnAsked.push({ path: req.url!, at: Date.now(), inFlight: ++inFlight });
      res.on('close', () => inFlight--);
      void cdnReady().then(() => res.writeHead(req.url === '/gone.png' ? 404 : 200, { 'content-length': 1024 }).end());
    });
    await new Promise<void>((done) => cdn.listen(0, '127.0.0.1', done));
    // Another name for this machine, so another host than the site's
    cdnBase = `http://localhost:${(cdn.address() as AddressInfo).port}`;
  });
  afterEach(async () => {
    cdn.closeAllConnections();
    await new Promise((done) => cdn.close(done));
  });
  const site = (perPage: number) => {
    const names = Array.from({ length: 6 }, (_, i) => `/p${i}`);
    const links = names.map((name) => `<a href="${name}">Page ${name}</a>`).join('');
    const pics = (page: string) => Array.from({ length: perPage }, (_, i) => `<img src="${cdnBase}/${page}-${i}.png" alt="Picture ${i}">`).join('');
    pages['/'] = links + pics('home');
    for (const name of names) pages[name] = links + pics(name.slice(1));
  };
  const pageTimes = () => asked.filter((r) => pages[r.path] && r.method === 'GET').map((r) => r.at);

  it('asks for them while pages are fetched, at most two at a time, and once each', async () => {
    site(3);
    pages['/p5'] += `<img src="${cdnBase}/gone.png" alt="Gone">`;
    const result = await audit({ perHostDelayMs: 80, perHostConcurrency: 2 }).auditWithCrawl(`${base}/`, 7, 2);
    expect(cdnAsked.some((r) => r.at < Math.max(...pageTimes()))).toBe(true);
    expect(Math.max(...cdnAsked.map((r) => r.inFlight))).toBeLessThanOrEqual(2);
    // The missing image is confirmed with GET
    expect(cdnAsked.map((r) => r.path).sort()).toEqual([...new Set(cdnAsked.map((r) => r.path)), '/gone.png'].sort());
    expect(verdict(result, 'images-broken', '/p5')).toMatchObject({ status: 'fail', details: { brokenCount: 1 } });
    const phases = (result.extras?.['crawl'] as { phases: Record<string, { requests: number }> }).phases;
    expect(phases['imageChecks']!.requests).toBe(cdnAsked.length);
  });

  it('spaces those past the first 20 like page requests', async () => {
    site(0);
    pages['/'] += Array.from({ length: 26 }, (_, i) => `<img src="${cdnBase}/${i}.png" alt="Picture ${i}">`).join('');
    await audit({ perHostDelayMs: 60 }).auditWithCrawl(`${base}/`, 7, 2);
    const extra = cdnAsked.filter((r) => parseInt(r.path.slice(1), 10) >= 20).map((r) => r.at);
    expect(extra).toHaveLength(6);
    // The first of them takes its slot when no more than two of the first 20 are on their way
    expect(aheadOfSlot(cdnAsked[17]!.at, extra, 60)).toBeLessThanOrEqual(CLOCK_MS);
  });

  it('does not hold up the pages when that host is slow', async () => {
    site(3);
    // It answers nothing until every page was asked for
    let pagesFirst = true;
    const pagesAsked = () => new Set(asked.filter((r) => pages[r.path]).map((r) => r.path)).size;
    cdnReady = async () => {
      const from = Date.now();
      while (pagesAsked() < 7 && Date.now() - from < 10_000) await new Promise((done) => setTimeout(done, 5));
      pagesFirst &&= pagesAsked() === 7;
    };
    await audit().auditWithCrawl(`${base}/`, 7, 2);
    expect(pagesFirst).toBe(true);
    expect(new Set(cdnAsked.map((r) => r.path)).size).toBe(21);
  });

  it('counts the ones asked early against max_urls', async () => {
    site(0);
    pages['/'] += Array.from({ length: 40 }, (_, i) => `<img src="${cdnBase}/${i}.png" alt="Picture ${i}">`).join('');
    const result = await audit({ perHostDelayMs: 20, ruleOptions: { 'images-broken': { max_urls: 5 } } }).auditWithCrawl(`${base}/`, 7, 2);
    expect(cdnAsked).toHaveLength(25);
    expect(verdict(result, 'images-broken')).toMatchObject({ status: 'not-measured', details: { notCheckedCount: 15 } });
  });

  it("leaves the site's own images for after the pages", async () => {
    site(0);
    for (const path of Object.keys(pages)) pages[path] += img(path.slice(1) || 'home');
    await audit({ perHostDelayMs: 30 }).auditWithCrawl(`${base}/`, 7, 2);
    expect(imageRequests()).toHaveLength(7);
    expect(Math.min(...imageRequests().map((r) => r.at))).toBeGreaterThanOrEqual(Math.max(...pageTimes()));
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

  it('asks an image that timed out once more, and passes no page over one left without an answer', async () => {
    const timeout = () => Object.assign(new Error('timed out'), { name: 'TimeoutError' });
    const tries = new Map<string, number>();
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      const path = new URL(String(input)).pathname;
      tries.set(path, (tries.get(path) ?? 0) + 1);
      if (path === '/silent.png' || (path === '/late.png' && tries.get(path) === 1)) throw timeout();
      return new Response(null, { status: path === '/late.png' ? 404 : 200, headers: { 'content-length': '10' } });
    }));
    const look = async (...names: string[]) => {
      const images = names.map((name) => ({ src: `https://cdn.test/${name}.png` }));
      return pageImages(await checkImages(service(), [{ images }], budget), images);
    };
    expect(await look('fine', 'late')).toMatchObject({ checked: 2, unanswered: 0, broken: [{ status: 404 }] });
    expect(await look('fine', 'silent')).toMatchObject({ checked: 1, unverified: 1, unanswered: 1, sizeUnanswered: 1, broken: [] });
  });

  it('asks with GET for a weight no file of the width asked for can have, and only for that', async () => {
    const requests: string[] = [];
    const accepts = new Set<string | null>();
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init?: RequestInit) => {
      requests.push(`${init?.method} ${new URL(String(input)).pathname}`);
      accepts.add(new Headers(init?.headers).get('accept'));
      // A resizing service that answers HEAD with the size of its original
      const small = String(input).includes('blinds') && init?.method === 'GET';
      return new Response(null, { status: 200, headers: { 'content-length': small ? '3949' : '951804' } });
    }));
    const images = ['https://cdn.test/blinds.jpeg?imwidth=160', 'https://cdn.test/hero.jpeg?imwidth=1600', 'https://cdn.test/plain.jpeg'].map((src) => ({ src }));
    const page = pageImages(await checkImages(service(), [{ images }], budget), images);
    expect([...page.sizes.values()]).toEqual([3949, 951804, 951804]);
    expect(requests.sort()).toEqual(['GET /blinds.jpeg', 'HEAD /blinds.jpeg', 'HEAD /hero.jpeg', 'HEAD /plain.jpeg']);
    // As a browser asks, or a service that sends WebP answers with the size of the PNG
    expect([...accepts]).toEqual([expect.stringContaining('image/webp')]);
  });

  it('learns the size of an image the link cache already knows loads', async () => {
    const cache = { get: (url: string) => ({ statusCode: 200, isValid: true, finalUrl: url }), set: () => {} };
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

  it('asks a crawl\'s cached images for their size while it runs, and no answer twice after it', async () => {
    const cache = { get: (url: string) => ({ statusCode: 200, isValid: true, finalUrl: url }), set: () => {} };
    const fetch = vi.fn(async () => new Response(null, { status: 200, headers: { 'content-length': '400000' } }));
    vi.stubGlobal('fetch', fetch);
    const images = Array.from({ length: 4 }, (_, i) => ({ src: `https://cdn.test/${i}.png` }));
    const urls = service({ cache });
    const early = new EarlyImageChecks(urls, { maxPerPage: 200, maxUrls: 100 });
    early.add(images);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(4));
    await new Promise((done) => setTimeout(done, 20));
    const page = pageImages(await checkImages(urls, [{ images }], budget, await early.finish()), images);
    expect(fetch).toHaveBeenCalledTimes(4);
    expect(page.sizes.size).toBe(4);
  });

  it("takes one turn for the size of an image past the first 20 the link cache knows, not one for the cache's answer too", async () => {
    const cache = { get: (url: string) => ({ statusCode: 200, isValid: true, finalUrl: url }), set: () => {} };
    const requests: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      requests.push(String(input));
      return new Response(null, { status: 200, headers: { 'content-length': '400000' } });
    }));
    const past = Array.from({ length: 26 }, (_, i) => ({ src: `https://cdn.test/${i}.png` }));
    let turns = 0;
    const hostDelayMs = () => (turns++, 0);
    const check = await checkImages(service({ cache }), [{ images: past }], { ...budget, hostDelayMs });
    expect(pageImages(check, past).sizes.size).toBe(26);
    expect(requests).toHaveLength(26);
    // The first 20 take one for their size, which is asked after the status; two reads are not turns
    expect(turns).toBeLessThanOrEqual(28);

    turns = 0;
    requests.length = 0;
    const early = new EarlyImageChecks(service({ cache }), { maxPerPage: 200, maxUrls: 100, hostDelayMs });
    early.add(past);
    await vi.waitFor(() => expect(requests).toHaveLength(26));
    expect([...(await early.finish()).values()].map((info) => info.contentLength)).toEqual(Array(26).fill(400000));
    // Two lanes ask, and each may take a turn that finds nothing left
    expect(turns).toBeLessThanOrEqual(28);
  });

  it('asks again after the crawl for an image that did not answer in the moment it was given', async () => {
    let release = false;
    vi.stubGlobal('fetch', vi.fn((_: string, init: RequestInit) =>
      release
        ? Promise.resolve(new Response(null, { status: 200 }))
        : new Promise((_, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason)))
    ));
    const images = [{ src: 'https://cdn.test/slow.png' }];
    const urls = service();
    const early = new EarlyImageChecks(urls, { maxPerPage: 200, maxUrls: 100 });
    early.add(images);
    await new Promise((done) => setTimeout(done, 10));
    const known = await early.finish();
    expect(known.size).toBe(0);
    release = true;
    expect(pageImages(await checkImages(urls, [{ images }], budget, known), images)).toMatchObject({ checked: 1, notChecked: 0 });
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
