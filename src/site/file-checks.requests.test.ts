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
import { MAX_COUNTED_BYTES, OUT_OF_BUDGET } from './file-words.js';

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
    // The host paused after its 429 or 503, so a file that waits behind the pause may not have been asked
    for (const path of ['/429.js', '/503.js', '/silent.js', '/endless.js']) {
      const answer = of(path);
      if (paths().includes(path)) expect(answer).toMatchObject({ check: 'unverified', bytes: null, reason: expect.stringMatching(/^asked, /) });
      else expect(answer).toMatchObject({ check: 'not-checked', reason: expect.stringMatching(/^not asked/) });
    }
    expect(of('/429.js')).toMatchObject({ status: 429, reason: 'asked, told to come back later (HTTP 429) and out of time to do so' });
    expect(check.pastLimit).toBe([...check.results.values()].filter(({ reason }) => reason === OUT_OF_BUDGET).length);
  });

  it('tells a silent server from a body that does not end', async () => {
    const { of } = await run([['/silent.js', '/endless.js']], { foreign: true, budget: { budgetMs: 500 } });
    expect(of('/silent.js')).toMatchObject({ check: 'unverified', status: null, reason: 'asked, no answer before the time limit of the file checks' });
    expect(of('/endless.js')).toMatchObject({ check: 'unverified', status: 200, reason: 'asked, answered HTTP 200, and its body was not finished at the time limit' });
  });

  it('says the same when it is the request that times out', async () => {
    const { of } = await run([['/silent.js', '/endless.js']], { service: { timeoutMs: 300 } });
    expect(of('/silent.js')).toMatchObject({ check: 'unverified', status: null });
    expect(of('/endless.js')).toMatchObject({ check: 'unverified', status: 200, bytes: null, reason: 'asked, answered HTTP 200, and its body broke off or did not end in time' });
  });

  it('is told apart among the images as well', async () => {
    const images: ImageCheck = { results: new Map(), notChecked: new Set([`${base}/a.png`, `${base}/b.png`]), sizeNotAsked: new Set() };
    const shown = { images: [{ src: `${base}/a.png` }, { src: `${base}/b.png` }] as never, files: [] };
    const { results, pastLimit } = await checkFiles([shown], images, { service: new UrlService({ siteUrl: base }), budget: { maxPerPage: 9, maxUrls: 9, budgetMs: 100 }, heard: new Map([[`${base}/a.png`, 429]]) });
    expect(results.get(`${base}/a.png`)).toMatchObject({ check: 'unverified', status: 429 });
    expect(results.get(`${base}/b.png`)).toMatchObject({ check: 'not-checked', reason: OUT_OF_BUDGET });
    expect(pastLimit).toBe(1);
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

  it('takes the first files of each page of the site whatever the time limit', async () => {
    const { check, of } = await run([many(30), many(15, 'g')], { budget: { budgetMs: 0, hostDelayMs: 200 } });
    expect(paths()).toHaveLength(35);
    expect(of('/f19.js').check).toBe('ok');
    expect(of('/f20.js')).toMatchObject({ check: 'not-checked', reason: OUT_OF_BUDGET });
    expect(check.pastLimit).toBe(10);
  });

  it('spaces the others, and all files of other hosts, by the delay of the host', async () => {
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

  it('leaves a host alone that refused the images, and does not blame the limit', async () => {
    const refused = { url: `${base}/x.png`, status: 429, rateLimited: true } as UrlInfo;
    const images: ImageCheck = { results: new Map([[refused.url, refused]]), notChecked: new Set(), sizeNotAsked: new Set() };
    const { of, check } = await run([['/a.js']], { images });
    expect(paths()).toEqual([]);
    expect(of('/a.js')).toMatchObject({ check: 'not-checked', reason: 'not asked: its host kept refusing requests' });
    expect(check.pastLimit).toBe(0);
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
