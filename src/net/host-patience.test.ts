/**
 * A host that keeps refusing or never answers takes a bounded time; one that
 * answers is asked everything, and a caller's budget holds for every wait.
 */
import * as http from 'node:http';
import * as net from 'node:net';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { checkExternalLinks, externalLinksExtras } from '../site/external-links.js';
import type { LinkInfo } from '../types.js';
import { hostPortKey, OPEN_POLICY, runWithNetPolicy } from './policy.js';
import { UrlService, type UrlServiceOptions } from './url-service.js';

const servers: net.Server[] = [];
const sockets = new Set<net.Socket>();
afterEach(() => {
  for (const socket of sockets) socket.destroy();
  for (const server of servers.splice(0)) server.close();
});

async function listen(server: net.Server): Promise<string> {
  servers.push(server);
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('error', () => {});
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
}

type Reply = number | { status: number; headers: Record<string, string> } | 'silent';

/** A site that answers as `reply` says, with every request it got */
async function site(reply: (path: string, asked: number) => Reply): Promise<{ url: string; asked: string[] }> {
  const asked: string[] = [];
  const url = await listen(
    http.createServer((req, res) => {
      asked.push(`${req.method} ${req.url}`);
      const answer = reply(req.url!, asked.length);
      if (answer === 'silent') return;
      const { status, headers } = typeof answer === 'number' ? { status: answer, headers: {} } : answer;
      res.writeHead(status, { 'content-length': '0', ...headers }).end();
    })
  );
  return { url, asked };
}

const limited = (seconds: number): Reply => ({ status: 429, headers: { 'retry-after': String(seconds) } });
const paths = (url: string, count: number) => Array.from({ length: count }, (_, i) => `${url}p${i}`);

/** Ask with small waits; the servers are on this machine */
function under<T>(sites: string[], options: UrlServiceOptions, fn: (urls: UrlService) => Promise<T>): Promise<T> {
  const allowHosts = new Set(sites.map((raw) => hostPortKey(new URL(raw).hostname, new URL(raw).port)));
  return runWithNetPolicy({ blockPrivate: true, allowHosts }, () =>
    fn(new UrlService({ siteUrl: 'https://audited.test/', timeoutMs: 100, maxRetryAfterMs: 100, backoffBaseMs: 5, ...options }))
  );
}

describe('a host that keeps refusing', () => {
  it('is given up after one wait when it asks for far longer than a run waits', async () => {
    const { url, asked } = await site(() => limited(3600));
    await under([url], {}, async (urls) => {
      const answers = await Promise.all(paths(url, 50).map((link) => urls.status(link)));
      // Two at a time, a HEAD and a GET each, before the pause and after it
      expect(asked.length).toBeLessThanOrEqual(8);
      expect(answers.every((info) => info.verdict !== 'ok' && info.verdict !== 'broken')).toBe(true);
      expect(answers.filter((info) => info.rateLimited)).toHaveLength(4);
      expect(answers.filter((info) => info.failure === 'host-refused')).toHaveLength(46);
      const [host] = urls.givenUpHosts();
      expect(host).toEqual({ host: new URL(url).host, reason: 'refused', status: 429, notAsked: 48 });
    });
  });

  it('is given up after as many pauses in vain as one link gets retries, however many links wait', async () => {
    const { url, asked } = await site(() => 429);
    await under([url], {}, async (urls) => {
      const answers = await Promise.all(paths(url, 30).map((link) => urls.status(link)));
      expect(answers.filter((info) => info.rateLimited).length).toBeLessThanOrEqual(8);
      expect(asked.length).toBeLessThanOrEqual(4 * 4);
      expect(urls.givenUpHosts()).toHaveLength(1);
      // The rules after the checks ask it once more, and no further
      urls.tryGivenUpAgain();
      const before = asked.length;
      const later = await Promise.all(['a', 'b', 'c', 'd', 'e'].map((path) => urls.status(url + path)));
      expect(later.every((info) => info.verdict !== 'ok' && info.verdict !== 'broken')).toBe(true);
      expect(asked.length - before).toBeLessThanOrEqual(4);
    });
  });

  it('is asked everything when it answers between refusals, or when single pages of it are down', async () => {
    let turn = 0;
    const often = await site((_, asked) => (asked % 5 === 0 && turn++ < 100 ? limited(0) : 200));
    const down = await site((path) => (/p[0-9]$/.test(path) ? 503 : 200));
    await under([often.url, down.url], { siteUrl: down.url }, async (urls) => {
      const answers = await Promise.all(paths(often.url, 60).map((link) => urls.status(link)));
      expect(answers.every((info) => info.status === 200)).toBe(true);
      const pages = await Promise.all(paths(down.url, 30).map((link) => urls.status(link)));
      expect(pages.map((info) => info.status)).toEqual([...Array(10).fill(503), ...Array(20).fill(200)]);
      expect(urls.givenUpHosts()).toEqual([]);
    });
  });

  it('does not hold up, or take the blame of, a host whose links redirect to it', async () => {
    const refusing = await site(() => limited(3600));
    const front = await site((path) => (path.startsWith('/go') ? { status: 302, headers: { location: `${refusing.url}x${path.slice(3)}` } } : 200));
    await under([refusing.url, front.url], { siteUrl: front.url }, async (urls) => {
      const gone = Promise.all(Array.from({ length: 6 }, (_, i) => urls.status(`${front.url}go${i}`)));
      const started = Date.now();
      const own = await Promise.all(paths(front.url, 20).map((link) => urls.status(link)));
      expect(own.every((info) => info.status === 200)).toBe(true);
      // Under one wait of the other host
      expect(Date.now() - started).toBeLessThan(95);
      expect((await gone).every((info) => info.rateLimited)).toBe(true);
      expect(urls.givenUpHosts().map(({ host }) => host)).toEqual([new URL(refusing.url).host]);
    });
  });
});

describe('a host that does not answer', () => {
  it('is given up after three links when it never answered', async () => {
    const { url, asked } = await site(() => 'silent');
    await under([url], {}, async (urls) => {
      const answers = await Promise.all(paths(url, 40).map((link) => urls.status(link)));
      expect(asked.length).toBeLessThanOrEqual(8);
      expect(answers.every((info) => info.verdict === 'unknown')).toBe(true);
      expect(answers.filter((info) => info.failure === 'host-silent').length).toBeGreaterThanOrEqual(36);
    });
  });

  it('gets more time when it answered before, and is asked everything when it comes back', async () => {
    const { url } = await site((path) => {
      const n = Number(path.slice(2));
      return n >= 4 && n < 18 ? 'silent' : 200;
    });
    await under([url], { timeoutMs: 40 }, async (urls) => {
      const answers = await Promise.all(paths(url, 30).map((link) => urls.status(link)));
      expect(answers.filter((info) => info.status === 200)).toHaveLength(16);
      expect(urls.givenUpHosts()).toEqual([]);
    });
  });

  it('is told while it is waited for, with how many links it left unanswered', async () => {
    const { url } = await site(() => 'silent');
    await under([url], { perHostConcurrency: 1 }, async (urls) => {
      const all = Promise.all(paths(url, 2).map((link) => urls.status(link)));
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(urls.waits()).toEqual([{ host: new URL(url).host, reason: 'no-answer', unanswered: 1 }]);
      await all;
      expect(urls.waits()).toEqual([]);
    });
  });
});

describe('a status check whose GET got no answer', () => {
  it('is not verified, whatever its HEAD said; one GET confirms is broken', async () => {
    const server = http.createServer((req, res) => {
      if (req.method === 'HEAD') return void res.writeHead(req.url!.startsWith('/5') ? 500 : 404).end();
      if (req.url === '/gone') return void res.writeHead(404).end();
      if (req.url === '/reset') return void req.socket.destroy();
      // Any other: silence
    });
    const url = await listen(server);
    await under([url], { siteUrl: url }, async (urls) => {
      for (const path of ['bsky', '5xx', 'reset']) {
        expect(await urls.status(url + path)).toMatchObject({ status: 0, verdict: 'unknown' });
        expect(await urls.firstHop(url + path)).toMatchObject({ status: 0, verdict: 'unknown' });
      }
      expect(await urls.status(`${url}gone`)).toMatchObject({ status: 404, verdict: 'broken' });
    });
  });
});

describe('the budget of the external links', () => {
  const links = (urls: string[]) => [{ url: 'https://audited.test/', links: urls.map((href) => ({ href, isInternal: false }) as LinkInfo) }];

  it('holds while other requests to the same host sit out a pause, in the slots and on the same URL', async () => {
    const { url } = await site(() => limited(60));
    await runWithNetPolicy(OPEN_POLICY, async () => {
      const run = new AbortController();
      const urls = new UrlService({ siteUrl: 'https://audited.test/', signal: run.signal });
      // Images: no budget of their own, and both of the host's slots
      const images = [`${url}p0`, `${url}p1`].map((image) => urls.status(image).catch(() => 'stopped'));
      await new Promise((resolve) => setTimeout(resolve, 100));
      const started = Date.now();
      const check = await checkExternalLinks(urls, links(paths(url, 20)), { maxUrls: 100, budgetMs: 200 });
      expect(Date.now() - started).toBeLessThan(1_000);
      expect(check.notChecked.size).toBe(20);
      expect(urls.waits()).toMatchObject([{ reason: 'rate-limited', status: 429 }]);
      run.abort();
      expect(await Promise.all(images)).toEqual(['stopped', 'stopped']);
    });
  });

  it('does not take the answer from a caller that has no budget', async () => {
    const { url } = await site((_, asked) => (asked <= 2 ? { status: 429, headers: { 'retry-after': '1' } } : 200));
    await runWithNetPolicy(OPEN_POLICY, async () => {
      const urls = new UrlService({ siteUrl: 'https://audited.test/' });
      const check = checkExternalLinks(urls, links([`${url}p0`]), { maxUrls: 100, budgetMs: 150 });
      const image = urls.status(`${url}p0`);
      expect((await check).notChecked.size).toBe(1);
      expect((await image).status).toBe(200);
    });
  });

  it('lists the links of a host given up as not verified, with the reason', async () => {
    const { url } = await site(() => limited(3600));
    await under([url], {}, async (urls) => {
      const report = externalLinksExtras(await checkExternalLinks(urls, links(paths(url, 10)), { maxUrls: 100, budgetMs: 5_000 }))!;
      expect(report).toMatchObject({ checked: 10, broken: 0, couldNotVerify: 10 });
      const reasons = new Set(report.unverifiedTargets.map((target) => target.reason));
      expect(reasons).toEqual(new Set(['rate-limited (HTTP 429)', 'not asked: its host kept refusing requests']));
    });
  });
});

describe('a pause that ends after the run\'s time limit', () => {
  const limitedRun = (origin: string, endsAt: number) => {
    const urls = new UrlService({ siteUrl: origin });
    urls.pace = { ready: async () => {}, answered: () => {}, pause: () => {}, gapMs: () => 0, turn: async () => true, endsAt: () => endsAt };
    return urls;
  };

  it('is not waited for: the page keeps its refusal, and the next request is not made', async () => {
    const { url } = await site(() => limited(20));
    const urls = limitedRun(new URL(url).origin, Date.now() + 1_000);
    const started = Date.now();
    expect(await urls.status(`${url}a`)).toMatchObject({ status: 429, rateLimited: true, retryCut: true });
    expect(await urls.status(`${url}b`)).toMatchObject({ status: 0, failure: 'time-limit' });
    expect(Date.now() - started).toBeLessThan(1_000);
  });
});
