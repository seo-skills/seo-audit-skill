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
import { HOST_REFUSED, HOST_STOPPED, MAX_COUNTED_BYTES, OUT_OF_BUDGET, OUT_OF_TIME } from './file-words.js';

const MB = 1024 * 1024;
let server: http.Server;
let base: string;
let asked: Array<{ path: string; at: number; method: string }>;
/** What the server does instead, when it answers true */
let instead: (req: http.IncomingMessage, res: http.ServerResponse) => boolean;

beforeEach(async () => {
  asked = [];
  instead = () => false;
  server = http.createServer((req, res) => {
    const path = req.url!;
    asked.push({ path, at: Date.now(), method: req.method! });
    if (instead(req, res)) return;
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
  /** The files are on a host the crawl did not read */
  foreign?: boolean;
  /** How long the server takes for each answer */
  slowMs?: number;
}
async function run(pages: string[][], { budget, service, ask, images, foreign, slowMs }: Run = {}) {
  if (slowMs) instead = (_, res) => !!setTimeout(() => res.writeHead(200).end('ok'), slowMs);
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

  it.each([['the site', false], ['another host', true]])('takes every file of %s without a space between them, as many at once as the crawl asks', async (_, foreign) => {
    let now = 0;
    let most = 0;
    instead = (_req, res) => {
      most = Math.max(most, ++now);
      setTimeout(() => {
        now--;
        res.writeHead(200).end('ok');
      }, 10);
      return true;
    };
    const { check } = await run([many(45)], { foreign, budget: { hostDelayMs: 200 }, service: { perHostConcurrency: 3 } });
    expect(paths()).toHaveLength(45);
    expect(most).toBe(3);
    expect(asked.at(-1)!.at - asked[0]!.at).toBeLessThan(2000);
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

  it('spaces the files of other hosts by a delay longer than the default one', async () => {
    await run([many(4)], { foreign: true, budget: { hostDelayMs: 250 } });
    const gaps = asked.slice(1).map(({ at }, i) => at - asked[i]!.at);
    expect(gaps).toHaveLength(3);
    for (const gap of gaps) expect(gap).toBeGreaterThanOrEqual(220);
  });

  it('asks for the files on most pages first', async () => {
    const { of } = await run([['/one.js', '/two.js', '/three.js'], ['/two.js', '/three.js'], ['/three.js']], { foreign: true, budget: { maxUrls: 2 } });
    expect(paths()).toEqual(['/three.js', '/two.js']);
    expect(of('/one.js').reason).toBe(OUT_OF_BUDGET);
  });

  it('leaves the files on fewest pages when time runs out, the first of a page too', async () => {
    const { of } = await run([['/one.js', '/two.js', '/three.js'], ['/two.js', '/three.js'], ['/three.js']], { budget: { budgetMs: 700 }, service: { ownConcurrency: 1 }, slowMs: 300 });
    expect(paths()[0]).toBe('/three.js');
    expect(of('/one.js').check).not.toBe('ok');
    expect(of('/three.js').check).toBe('ok');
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
    expect(of('/a.js')).toMatchObject({ check: 'not-checked', reason: HOST_REFUSED });
    expect(check.notAsked).toEqual({ pastLimit: 0, outOfTime: 0, hostStopped: 1 });
  });

  it('counts a redirect dropped at the time limit as asked', async () => {
    const service = {
      isSite: () => false,
      requestsAtOnce: () => 2,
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

  it.each(['silent', 'endless', '503', '500'])('is left alone after three files in a row: %s', async (kind) => {
    const started = Date.now();
    const { check } = await run([broken(kind)], { budget: { budgetMs: 20_000, requestMs: 300 } });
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

describe('a host that answers 429', () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => `/f${i}.js`);
  const refuse = (res: http.ServerResponse, after?: number) => !!res.writeHead(429, after === undefined ? {} : { 'retry-after': String(after) }).end();

  it('is waited for, asked for one file, and asked on for all of them', async () => {
    let refusals = 0;
    instead = (_, res) => refusals++ < 4 && refuse(res, 1);
    const { check } = await run([many(30)], { budget: { budgetMs: 20_000 }, service: { ownConcurrency: 2 } });
    expect([...check.results.values()].filter((answer) => answer.check === 'ok')).toHaveLength(30);
    expect(check.notAsked).toEqual({ pastLimit: 0, outOfTime: 0, hostStopped: 0 });
    expect(asked[2]!.at - asked[0]!.at).toBeGreaterThanOrEqual(950);
    expect(paths()).toHaveLength(34);
    // At the pace of one at a time: probes that were refused put no gap between the files after them
    expect(asked.at(-1)!.at - asked[5]!.at).toBeLessThan(2000);
  });

  it('is asked for fewer at once, and rarely for more again when that is refused each time', async () => {
    let now = 0;
    instead = (_, res) => {
      if (now >= 2) return refuse(res, 0);
      now++;
      setTimeout(() => {
        now--;
        res.writeHead(200).end('ok');
      }, 30);
      return true;
    };
    const { check } = await run([many(40)], { budget: { budgetMs: 20_000 }, service: { ownConcurrency: 5 } });
    expect([...check.results.values()].filter((answer) => answer.check === 'ok')).toHaveLength(40);
    // Three of the first five, then one for each step up, which come ever later
    expect(paths().length).toBeGreaterThan(43);
    expect(paths().length).toBeLessThanOrEqual(47);
  });

  it('gets a gap between two files when it refuses even one at a time', async () => {
    instead = (_, res) => asked.length === 3 && refuse(res, 0);
    await run([many(20)], { budget: { budgetMs: 20_000 }, service: { ownConcurrency: 1 } });
    expect(paths()).toHaveLength(21);
    for (const i of [4, 5, 6]) expect(asked[i]!.at - asked[i - 1]!.at).toBeGreaterThanOrEqual(180);
    // Ten answers later it is gone
    expect(asked.at(-1)!.at - asked[14]!.at).toBeLessThan(180);
  });

  it('is left alone when it refuses the file after the second pause too', async () => {
    const pages = [Array.from({ length: 40 }, (_, i) => `/429${i}.js`)];
    const started = Date.now();
    instead = (_, res) => refuse(res, 1);
    const { check } = await run(pages, { budget: { budgetMs: 20_000 } });
    expect(Date.now() - started).toBeGreaterThanOrEqual(1950);
    expect(Date.now() - started).toBeLessThan(4000);
    // Two together, a probe after the first pause, and two after the second
    expect(paths()).toHaveLength(5);
    const unasked = [...check.results.values()].filter(({ reason }) => reason === HOST_REFUSED);
    expect(unasked).toHaveLength(35);
    expect(check.notAsked).toEqual({ pastLimit: 0, outOfTime: 0, hostStopped: 35 });
  });

  it('may still answer what it was asked before', async () => {
    instead = (req, res) => (req.url === '/f0.js' ? refuse(res, 60) : !!setTimeout(() => res.writeHead(200).end('ok'), 200));
    const { of } = await run([many(9)], { budget: { budgetMs: 20_000 } });
    expect(of('/f1.js')).toMatchObject({ check: 'ok' });
    expect(of('/f0.js')).toMatchObject({ check: 'unverified', status: 429 });
    expect(of('/f2.js')).toMatchObject({ check: 'not-checked', reason: HOST_REFUSED });
  });

  it('for one file only keeps the others, and asks for it three times', async () => {
    instead = (req, res) => req.url === '/f0.js' && refuse(res, 0);
    const { check, of } = await run([many(20)], { budget: { budgetMs: 20_000 } });
    expect([...check.results.values()].filter((answer) => answer.check === 'ok')).toHaveLength(19);
    expect(of('/f0.js')).toMatchObject({ check: 'unverified', status: 429 });
    expect(paths().filter((path) => path === '/f0.js')).toHaveLength(3);
  });

  it('goes on at its pace when a few files are always refused', async () => {
    const bad = new Set([3, 9, 15, 21, 27].map((i) => `/f${i}.js`));
    instead = (req, res) => bad.has(req.url!) && refuse(res, 0);
    const { check, of } = await run([many(200)], { budget: { budgetMs: 20_000 } });
    expect([...check.results.values()].filter((answer) => answer.check === 'ok')).toHaveLength(195);
    for (const path of bad) expect(of(path)).toMatchObject({ check: 'unverified', status: 429 });
    expect(check.notAsked).toEqual({ pastLimit: 0, outOfTime: 0, hostStopped: 0 });
    // Tried again soon, so that the pace it took is given back
    expect(paths().lastIndexOf('/f9.js', 40)).toBeGreaterThan(paths().indexOf('/f9.js'));
  });

  it('is asked for a file it refused with nothing beside it', async () => {
    let now = 0;
    const beside: number[] = [];
    instead = (req, res) => {
      const first = !paths().slice(0, -1).includes(req.url!);
      if (req.url === '/f3.js' && first) return refuse(res, 0);
      if (!first) beside.push(now);
      now++;
      setTimeout(() => {
        now--;
        res.writeHead(200).end('ok');
      }, 20 + (asked.length % 3) * 15);
      return true;
    };
    // The pace is back at two at once before the file is asked for again
    const { of } = await run([many(30)], { budget: { budgetMs: 20_000 }, service: { ownConcurrency: 5 } });
    expect(of('/f3.js').check).toBe('ok');
    expect(beside).toEqual([0]);
  });

  it('holds nothing up after the file checks', async () => {
    const paused: string[] = [];
    const urls = new UrlService({ siteUrl: base });
    urls.pace = { ready: async () => {}, answered: () => {}, gapMs: () => 0, turn: async () => true, pause: (url: string) => paused.push(url) } as never;
    instead = (req, res) => req.url!.startsWith('/f') && refuse(res, 1);
    await checkFiles([page(many(5))], undefined, { service: urls, budget: { maxPerPage: 9, maxUrls: 9, budgetMs: 20_000 } });
    const started = Date.now();
    expect(await urls.status(`${base}/robots.txt`)).toMatchObject({ status: 200 });
    expect(Date.now() - started).toBeLessThan(300);
    expect(paused).toEqual([]);
  });
});

describe('a file that answers 503', () => {
  it('is asked for again, alone', async () => {
    let refusals = 0;
    instead = (req, res) => req.url === '/a.js' && refusals++ < 1 && !!res.writeHead(503, { 'retry-after': '1' }).end();
    const { of } = await run([['/a.js', '/b.js', '/c.js']]);
    expect(of('/a.js')).toMatchObject({ check: 'ok', status: 200 });
    expect(asked.find(({ path }) => path === '/c.js')!.at - asked[0]!.at).toBeLessThan(500);
  });
});

describe('a picture', () => {
  const ask = async (paths: string[]) => {
    const { results } = await checkFiles([{ images: [], files: paths.map((path) => ({ url: base + path, kind: 'image' as const, source: 'poster' as const })) }], undefined, { service: new UrlService({ siteUrl: base }), budget: { maxPerPage: 9, maxUrls: 9, budgetMs: 5000 } });
    return (path: string) => results.get(base + path)!;
  };
  const methods = (path: string) => asked.filter((one) => one.path === path).map(({ method }) => method);

  it('is asked for with HEAD, and with GET where that does not do', async () => {
    instead = (req, res) => {
      const image = { 'content-type': 'image/png' };
      if (req.url === '/sized.png') return !!res.writeHead(200, { ...image, 'content-length': 700 }).end(req.method === 'HEAD' ? undefined : Buffer.alloc(700));
      if (req.url === '/refused.png' && req.method === 'HEAD') return !!res.writeHead(405).end();
      if (req.url === '/broken.png' && req.method === 'HEAD') return !!res.writeHead(500).end();
      if (req.url === '/gone.png') return !!res.writeHead(404).end();
      if (req.method === 'HEAD') return !!res.writeHead(200, { ...image, 'transfer-encoding': 'chunked' }).end();
      return !!res.writeHead(200, image).end(Buffer.alloc(300));
    };
    const of = await ask(['/sized.png', '/refused.png', '/unsized.png', '/broken.png', '/gone.png', '/drawn.svg']);
    expect(methods('/sized.png')).toEqual(['HEAD']);
    expect(of('/sized.png')).toMatchObject({ check: 'ok', bytes: 700 });
    for (const path of ['/refused.png', '/unsized.png', '/broken.png']) {
      expect(methods(path)).toEqual(['HEAD', 'GET']);
      expect(of(path)).toMatchObject({ check: 'ok', bytes: 300 });
    }
    expect(methods('/gone.png')).toEqual(['HEAD', 'GET']);
    expect(of('/gone.png')).toMatchObject({ check: 'broken', status: 404 });
    expect(methods('/drawn.svg')).toEqual(['GET']);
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
