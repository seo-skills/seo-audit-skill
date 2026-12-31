/**
 * How files are asked for: what may be requested, how fast, until when, and
 * what is said of a request that got no answer.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { RequestAbandonedError, UrlService, type UrlServiceOptions } from '../net/url-service.js';
import type { FileAnswer, ImageCheck, PageFile, UrlInfo, UrlRequester } from '../types.js';
import { checkFiles, type FileBudget, type FileRequests } from './file-checks.js';
import { HOST_STOPPED, MAX_COUNTED_BYTES, OUT_OF_BUDGET, OUT_OF_TIME } from './file-words.js';

const MB = 1024 * 1024;
let server: http.Server;
let base: string;
let asked: Array<{ path: string; at: number }>;

beforeEach(async () => {
  asked = [];
  server = http.createServer((req, res) => {
    const path = req.url!;
    asked.push({ path, at: Date.now() });
    const to = (location: string) => void res.writeHead(302, { location }).end();
    if (path === '/loop.js') return to('/loop2.js');
    if (path === '/loop2.js') return to('/loop.js');
    if (path === '/topriv.js') return to('/private/secret.js');
    if (path === '/hop.js') return to('/hop2.js');
    if (path === '/hop2.js') return to('/end.js');
    const step = /^\/new(\d+)\.js$/.exec(path) ?? /^\/chain-([a-f])\.js$/.exec(path);
    if (step) return to(/\d/.test(step[1]!) ? `/new${Number(step[1]) + 1}.js` : `/chain-${String.fromCharCode(step[1]!.charCodeAt(0) + 1)}.js`);
    if (/^\/(?:endless|silent|429|503|500)\d+\.js$/.test(path)) {
      if (path.startsWith('/endless')) return void res.writeHead(200, { 'content-type': 'text/javascript' }).write('let a;');
      return path.startsWith('/silent') ? undefined : void res.writeHead(Number(path.slice(1, 4))).end();
    }
    if (path === '/nowhere.js') return void res.writeHead(302).end();
    if (path === '/429.js') return void res.writeHead(429, { 'retry-after': '60' }).end();
    if (path === '/503.js') return void res.writeHead(503, { 'retry-after': '60' }).end();
    if (path === '/silent.js') return;
    if (path === '/endless.js') return void res.writeHead(200, { 'content-type': 'text/javascript' }).write('let a;');
    if (path === '/stated.js') return void res.writeHead(200, { 'content-length': 12 * MB }).end(Buffer.alloc(12 * MB));
    if (path === '/huge.js') {
      res.writeHead(200, { 'content-type': 'text/javascript' });
      return void res.end(Buffer.alloc(12 * MB));
    }
    res.writeHead(200, { 'content-type': 'text/javascript' }).end('ok();');
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(() => {
  server.closeAllConnections();
  return new Promise((done) => server.close(done));
});

const page = (paths: string[], kind: PageFile['kind'] = 'script') => ({ images: [], files: paths.map((path) => ({ url: path.startsWith('http') ? path : base + path, kind })) });
interface Run {
  budget?: Partial<FileBudget>;
  service?: UrlServiceOptions;
  ask?: Partial<FileRequests>;
  images?: ImageCheck;
  /** The files are on a host the crawl did not read, so all of them are spaced */
  foreign?: boolean;
}
async function run(pages: string[][], { budget, service, ask, images, foreign }: Run = {}) {
  const urls = new UrlService({ siteUrl: foreign ? 'https://shop.test/' : base, ...service });
  const check = await checkFiles(pages.map((paths) => page(paths)), images, { service: urls, budget: { maxPerPage: 200, maxUrls: 5000, budgetMs: 5000, ...budget }, ...ask });
  return { check, of: (path: string): FileAnswer => check.results.get(base + path)! };
}
const paths = () => asked.map(({ path }) => path);

describe('a redirect', () => {
  it('is followed one address at a time, and robots.txt is asked at each', async () => {
    const refuse = (url: string) => (url.includes('/private/') ? 'not asked: robots.txt disallows it' : null);
    const { of } = await run([['/topriv.js', '/hop.js']], { ask: { refuse } });
    expect(paths()).not.toContain('/private/secret.js');
    expect(of('/topriv.js')).toMatchObject({ check: 'unverified', redirectStatus: 302, redirectsTo: `${base}/private/secret.js`, reason: 'redirects to an address that was not asked: robots.txt disallows it' });
    expect(of('/hop.js')).toMatchObject({ check: 'ok', status: 200, redirects: 2, redirectStatus: 302, redirectsTo: `${base}/end.js`, bytes: 5 });
  });

  it('that goes round never works, and is known to be a redirect', async () => {
    const { of } = await run([['/loop.js', '/nowhere.js']]);
    expect(of('/loop.js')).toMatchObject({ check: 'unverified', redirects: null, redirectStatus: 302, reason: 'redirects in a loop' });
    expect(of('/nowhere.js')).toMatchObject({ check: 'unverified', status: 302, reason: 'answers HTTP 302 and names no address to go to' });
  });
});

describe('a file that was asked for and gave no answer', () => {
  it('says so, and how far it got when time ran out', async () => {
    const { of, check } = await run([['/429.js', '/503.js', '/silent.js', '/endless.js']], { foreign: true, budget: { budgetMs: 700 }, service: { perHostConcurrency: 8 } });
    // Refused twice and silent once: the host is left alone, so not every file is asked
    for (const path of ['/429.js', '/503.js', '/silent.js', '/endless.js']) {
      const answer = of(path);
      if (paths().includes(path)) expect(answer).toMatchObject({ check: 'unverified', bytes: null, reason: expect.stringMatching(/^(?:asked, |rate-limited|unavailable)/) });
      else expect(answer).toMatchObject({ check: 'not-checked', reason: expect.stringMatching(/^not asked/) });
    }
    expect(of('/429.js')).toMatchObject({ status: 429 });
    const { pastLimit, outOfTime, hostStopped } = check.notAsked!;
    expect(pastLimit + outOfTime + hostStopped).toBe([...check.results.values()].filter((answer) => answer.check === 'not-checked').length);
  });

  it('tells a silent server from a body that does not end', async () => {
    const { of } = await run([['/silent.js', '/endless.js']], { foreign: true, budget: { budgetMs: 500 } });
    expect(of('/silent.js')).toMatchObject({ check: 'unverified', status: null, reason: 'asked, no answer before the file checks stopped waiting' });
    expect(of('/endless.js')).toMatchObject({ check: 'unverified', status: 200, reason: 'asked, answered HTTP 200, and its body was not finished when the file checks stopped waiting' });
  });

  it('says the same when it is the request that times out', async () => {
    const { of } = await run([['/silent.js', '/endless.js']], { service: { timeoutMs: 300 } });
    expect(of('/silent.js')).toMatchObject({ check: 'unverified', status: null });
    expect(of('/endless.js')).toMatchObject({ check: 'unverified', status: 200, bytes: null, reason: 'asked, answered HTTP 200, and its body broke off or did not end in time' });
  });

  it('is told apart among the images as well', async () => {
    const images: ImageCheck = { results: new Map(), notChecked: new Set([`${base}/a.png`, `${base}/b.png`]), sizeNotAsked: new Set() };
    const shown = { images: [{ src: `${base}/a.png` }, { src: `${base}/b.png` }] as never, files: [] };
    const { results, notAsked } = await checkFiles([shown], images, { service: new UrlService({ siteUrl: base }), budget: { maxPerPage: 9, maxUrls: 9, budgetMs: 100 }, heard: new Map([[`${base}/a.png`, 429]]) });
    expect(results.get(`${base}/a.png`)).toMatchObject({ check: 'unverified', status: 429 });
    expect(results.get(`${base}/b.png`)).toMatchObject({ check: 'not-checked', reason: OUT_OF_BUDGET });
    expect(notAsked).toEqual({ pastLimit: 1, outOfTime: 0, hostStopped: 0 });
  });
});

describe('a file too large to read to its end', () => {
  it('is at least as large as what was read, unless its server states the size', async () => {
    const { of } = await run([['/huge.js', '/stated.js', '/a.js']]);
    expect(of('/huge.js')).toMatchObject({ check: 'ok', bytes: MAX_COUNTED_BYTES, bytesAtLeast: true, transferBytes: null });
    expect(of('/stated.js')).toMatchObject({ check: 'ok', bytes: 12 * MB, transferBytes: 12 * MB });
    expect(of('/stated.js').bytesAtLeast).toBeUndefined();
    expect(of('/a.js').bytesAtLeast).toBeUndefined();
  });
});

describe('how many are asked, and how fast', () => {
  const many = (n: number, name = 'f') => Array.from({ length: n }, (_, i) => `/${name}${i}.js`);

  it('takes every file of the site without a space between them, the first of each page before the others', async () => {
    const { check } = await run([many(30), many(15, 'g')], { budget: { hostDelayMs: 200 } });
    expect(paths()).toHaveLength(45);
    expect(paths().slice(0, 35)).not.toContain('/f20.js');
    expect(asked.at(-1)!.at - asked[0]!.at).toBeLessThan(1000);
    expect(check.notAsked).toEqual({ pastLimit: 0, outOfTime: 0, hostStopped: 0 });
  });

  it('stops all of them at the time limit, and at the one of the run', async () => {
    for (const budget of [{ budgetMs: 0 }, { deadline: Date.now() - 1 }]) {
      const { check, of } = await run([many(3)], { budget });
      expect(paths()).toEqual([]);
      expect(of('/f0.js')).toMatchObject({ check: 'not-checked', reason: OUT_OF_TIME });
      expect(check.notAsked).toMatchObject({ outOfTime: 3 });
    }
  });

  it('spaces the files of other hosts by the delay of the host', async () => {
    await run([many(4)], { foreign: true, budget: { hostDelayMs: 120 } });
    const gaps = asked.slice(1).map(({ at }, i) => at - asked[i]!.at);
    expect(gaps).toHaveLength(3);
    for (const gap of gaps) expect(gap).toBeGreaterThanOrEqual(90);
  });

  it('asks for the files on most pages first', async () => {
    const { of } = await run([['/one.js', '/two.js', '/three.js'], ['/two.js', '/three.js'], ['/three.js']], { foreign: true, budget: { maxUrls: 2 } });
    expect(paths()).toEqual(['/three.js', '/two.js']);
    expect(of('/one.js').reason).toBe(OUT_OF_BUDGET);
  });

  it('ends at once when the run is cancelled', async () => {
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 100);
    const started = Date.now();
    // Without the signal the turns between the files would be waited out
    await run([many(4)], { foreign: true, budget: { hostDelayMs: 1500, budgetMs: 20_000, signal: stop.signal }, service: { signal: stop.signal } }).catch(() => {});
    expect(Date.now() - started).toBeLessThan(1000);
    expect(paths()).toHaveLength(1);
  });

  it('waits for the turn a Crawl-delay gives, also for the first files', async () => {
    const urls = new UrlService({ siteUrl: base });
    const turns: string[] = [];
    urls.pace = { ready: async () => {}, answered: () => {}, turn: async (url: string) => (turns.push(url), true) } as never;
    await checkFiles([page(['/a.js', '/hop.js'])], undefined, { service: urls, budget: { maxPerPage: 9, maxUrls: 9, budgetMs: 1000 } });
    expect(turns.map((url) => url.replace(base, '')).sort()).toEqual(['/a.js', '/end.js', '/hop.js', '/hop2.js']);
  });

  it('leaves a host alone that refused the images', async () => {
    const refused = { url: `${base}/x.png`, status: 429, rateLimited: true } as UrlInfo;
    const images: ImageCheck = { results: new Map([[refused.url, refused]]), notChecked: new Set(), sizeNotAsked: new Set() };
    const { of, check } = await run([['/a.js']], { images });
    expect(paths()).toEqual([]);
    expect(of('/a.js')).toMatchObject({ check: 'not-checked', reason: HOST_STOPPED });
    expect(check.notAsked).toEqual({ pastLimit: 0, outOfTime: 0, hostStopped: 1 });
  });

  it('counts a redirect dropped at the time limit as asked', async () => {
    const service = {
      isSite: () => false,
      get: async (url: string, request: { heard?: (status: number) => void }) => {
        request.heard?.(0);
        if (!url.endsWith('/hop2.js')) return { url, status: 302, location: `${base}/hop2.js`, headers: {} } as unknown as UrlInfo;
        throw new RequestAbandonedError();
      },
    } as unknown as UrlRequester;
    const { results } = await checkFiles([page(['/hop.js'])], undefined, { service, budget: { maxPerPage: 9, maxUrls: 9, budgetMs: 1000 } });
    expect(results.get(`${base}/hop.js`)).toMatchObject({ check: 'unverified', redirectStatus: 302, redirectsTo: `${base}/hop2.js` });
  });
});

describe('a host that stops answering', () => {
  const broken = (kind: string, n = 40) => Array.from({ length: n }, (_, i) => `/${kind}${i}.js`);

  it.each(['silent', 'endless', '429', '503', '500'])('is left alone after three files in a row: %s', async (kind) => {
    const started = Date.now();
    const { check } = await run([broken(kind)], { budget: { budgetMs: 20_000, requestMs: 300 }, service: { backoffBaseMs: 200 } });
    expect(Date.now() - started).toBeLessThan(5000);
    // Two at a time, so one more may be under way
    expect(new Set(paths()).size).toBeLessThanOrEqual(5);
    const unasked = [...check.results.values()].filter(({ reason }) => reason === HOST_STOPPED);
    expect(unasked.length).toBeGreaterThanOrEqual(35);
    expect(unasked.some(({ url }) => paths().includes(url.replace(base, '')))).toBe(false);
    expect(check.notAsked).toEqual({ pastLimit: 0, outOfTime: 0, hostStopped: unasked.length });
  });

  it('is asked on while an answer comes in between, a 404 too', async () => {
    const { check } = await run([['/5000.js', '/5001.js', '/a.js', '/5002.js', '/5003.js', '/b.js', '/5004.js']], { service: { ownConcurrency: 1 } });
    expect(paths()).toHaveLength(7);
    expect(check.notAsked!.hostStopped).toBe(0);
  });

  it('is not waited for when it asks for more time than is left', async () => {
    const started = Date.now();
    const { of } = await run([['/429.js']], { budget: { budgetMs: 3000 } });
    expect(Date.now() - started).toBeLessThan(1000);
    expect(of('/429.js')).toMatchObject({ check: 'unverified', status: 429 });
  });

  it('does not hold up the files of another', async () => {
    const other = http.createServer((_, res) => void res.writeHead(200).end('ok'));
    await new Promise<void>((done) => other.listen(0, '127.0.0.1', done));
    const url = `http://127.0.0.1:${(other.address() as AddressInfo).port}/lib.js`;
    const { check } = await run([[...broken('500'), url]]);
    expect(check.results.get(url)).toMatchObject({ check: 'ok' });
    await new Promise((done) => other.close(done));
  });
});

describe('a chain of redirects', () => {
  it('is known as a loop when each address is a new one of the same form', async () => {
    const { of } = await run([['/new1.js']]);
    expect(paths()).toHaveLength(4);
    expect(of('/new1.js')).toMatchObject({ check: 'unverified', redirects: null, redirectStatus: 302, reason: 'redirects in a loop, to a new address each time' });
  });

  it('is followed five times', async () => {
    const { of } = await run([['/chain-a.js']]);
    expect(paths()).toEqual(['a', 'b', 'c', 'd', 'e', 'f'].map((step) => `/chain-${step}.js`));
    expect(of('/chain-a.js')).toMatchObject({ check: 'unverified', reason: 'redirects more than 5 times, so where it ends is not known' });
  });

  it('takes its requests from those the run may make', async () => {
    const { of } = await run([['/hop.js']], { budget: { maxUrls: 1 }, foreign: true });
    expect(paths()).toEqual(['/hop.js']);
    expect(of('/hop.js')).toMatchObject({ check: 'unverified', redirectStatus: 302, reason: 'redirects, and no request was left within max_urls to follow it' });
  });
});
