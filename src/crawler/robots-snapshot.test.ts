/**
 * One robots.txt reading per run: how each answer is read, 429s waited out,
 * the shared judge for target URLs, and a guard that nothing else in the
 * engine requests the file. Driven against local servers.
 */
import { describe, it, expect, afterEach, beforeAll, afterAll } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { judgeRobotsTargets, loadRobotsSnapshot, readRobotsTxt, robotsErrorMessage, type RobotsSnapshot } from './robots.js';
import { Auditor } from '../audit/auditor.js';
import type { CrawlWaiting } from './crawl-types.js';
import { allResults } from '../testing/test-results.js';

const servers: http.Server[] = [];
afterEach(() => {
  while (servers.length) servers.pop()!.close();
});

let home: string;
beforeAll(() => {
  home = mkdtempSync(join(tmpdir(), 'seomator-robots-'));
  process.env['SEOMATOR_HOME'] = home;
});
afterAll(() => rmSync(home, { recursive: true, force: true }));

async function serve(handler: http.RequestListener): Promise<string> {
  const server = http.createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** A robots.txt that answers each request with the next status in `statuses` */
async function robotsServer(statuses: number[], body = 'User-agent: *\nDisallow: /private\n', headers: Record<string, string> = {}) {
  let hits = 0;
  const base = await serve((req, res) => {
    if (req.url !== '/robots.txt') return void res.writeHead(404).end();
    const status = statuses[Math.min(hits++, statuses.length - 1)];
    res.writeHead(status, { 'content-type': 'text/plain', ...(status === 429 && headers) });
    res.end(status === 200 ? body : '');
  });
  return { base, hits: () => hits };
}

describe('how the robots.txt request ended', () => {
  it('reads a 200 as the file', async () => {
    const { base } = await robotsServer([200]);
    const snapshot = await loadRobotsSnapshot(`${base}/any/page`);
    expect(snapshot).toMatchObject({ url: `${base}/robots.txt`, origin: base, outcome: 'ok', status: 200 });
    expect(snapshot.content).toContain('Disallow: /private');
  });

  it('reads a 404 as no robots.txt, which allows everything', async () => {
    const { base } = await robotsServer([404]);
    const snapshot = await loadRobotsSnapshot(base);
    expect(snapshot).toMatchObject({ outcome: 'absent', status: 404 });
    expect(judgeRobotsTargets({ url: base, robotsTxt: snapshot }, [`${base}/private`], 'Googlebot')).toMatchObject({
      kind: 'judged',
      blocked: [],
      judged: 1,
    });
  });

  it('waits out a 429 for as long as Retry-After asks, then reads the file', async () => {
    const { base, hits } = await robotsServer([429, 200], undefined, { 'retry-after': '0' });
    // A backoff this long would time the test out: only Retry-After can be what it waited for
    const snapshot = await loadRobotsSnapshot(base, { backoffBaseMs: 60_000 });
    expect(snapshot).toMatchObject({ outcome: 'ok', status: 200 });
    expect(hits()).toBe(2);
  });

  it('gives up on a 429 that never lifts: could not be read', async () => {
    const { base, hits } = await robotsServer([429], undefined, { 'retry-after': '0' });
    const snapshot = await loadRobotsSnapshot(base, { retries: 2 });
    expect(snapshot).toMatchObject({ outcome: 'error', status: 429, problem: 'HTTP 429' });
    expect(hits()).toBe(3);
  });

  it('reads a 503 as could not be read, and says it is temporary on the site', async () => {
    const { base } = await robotsServer([503]);
    const snapshot = await loadRobotsSnapshot(base);
    expect(snapshot).toMatchObject({ outcome: 'error', status: 503, problem: 'HTTP 503' });
    const message = robotsErrorMessage(snapshot);
    expect(message).toContain(`${base}/robots.txt returned HTTP 503`);
    expect(message).toContain('rerun, nothing was changed');
    expect(message).toContain('stops Google from crawling the site');
  });

  it('asks once more when the connection broke', async () => {
    let asked = 0;
    const origin = await serve((_req, res) => {
      if (asked++ === 0) return void res.destroy();
      res.writeHead(200, { 'content-type': 'text/plain' }).end('User-agent: *');
    });
    expect(await loadRobotsSnapshot(origin)).toMatchObject({ outcome: 'ok', status: 200 });
    expect(asked).toBe(2);
  });

  it('reads a robots.txt that never answers as timed out', async () => {
    const base = await serve(() => {
      // Never answers
    });
    const snapshot = await loadRobotsSnapshot(base, { timeoutMs: 50 });
    expect(snapshot).toMatchObject({ outcome: 'error', status: null, problem: 'timed out' });
    expect(robotsErrorMessage(snapshot)).toContain('did not answer in time');
  });
});

describe('judging target URLs', () => {
  const snapshot: RobotsSnapshot = {
    url: 'https://example.com/robots.txt',
    origin: 'https://example.com',
    outcome: 'ok',
    status: 200,
    content: 'User-agent: Googlebot\nDisallow: /g\n\nUser-agent: *\nDisallow: /all\n',
  };

  it('judges as the agent it is given, skipping other origins one by one', () => {
    const urls = ['https://example.com/g/1', 'https://example.com/all/1', 'https://cdn.example.net/g/1'];
    expect(judgeRobotsTargets({ url: 'https://example.com/', robotsTxt: snapshot }, urls, 'Googlebot')).toEqual({
      kind: 'judged',
      blocked: [{ url: 'https://example.com/g/1', pattern: '/g' }],
      judged: 2,
      skipped: 1,
    });
    expect(judgeRobotsTargets({ url: 'https://example.com/', robotsTxt: snapshot }, urls, 'SomeBot')).toMatchObject({
      blocked: [{ url: 'https://example.com/all/1', pattern: '/all' }],
    });
  });

  it('judges nothing when robots.txt could not be read', () => {
    const failed: RobotsSnapshot = { url: 'https://example.com/robots.txt', origin: 'https://example.com', outcome: 'error', status: 503, problem: 'HTTP 503' };
    const verdict = judgeRobotsTargets({ url: 'https://example.com/', robotsTxt: failed }, ['https://example.com/a'], 'Googlebot');
    expect(verdict.kind).toBe('unverified');
  });

  it('answers a rule from the reading, never with a second request', async () => {
    expect(await readRobotsTxt({ url: 'https://example.com/', robotsTxt: snapshot })).toEqual({ statusCode: 200, html: snapshot.content });
  });
});

describe('one robots.txt request per run', () => {
  it('is requested once by a crawl audit, and every reader sees that answer', async () => {
    const requests: string[] = [];
    let robotsHits = 0;
    const base = await serve((req, res) => {
      requests.push(req.url ?? '');
      if (req.url === '/robots.txt') {
        // A rate limit first: the retry is part of the one reading
        if (robotsHits++ === 0) return void res.writeHead(429, { 'retry-after': '0' }).end();
        res.writeHead(200, { 'content-type': 'text/plain' });
        return void res.end('User-agent: *\nDisallow: /private\n');
      }
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(
        `<!doctype html><html lang="en"><head><title>Robots fixture page</title></head><body><h1>x</h1>` +
          `<p>${'Words on the page. '.repeat(30)}</p><a href="/public">p</a> <a href="/private">x</a></body></html>`
      );
    });
    const result = await new Auditor({ measureCwv: false, externalLinks: { enabled: false } }).auditWithCrawl(`${base}/`, 5, 1);
    expect(robotsHits).toBe(2);
    expect(result.coverage).toMatchObject({ robotsBlocked: 1, robotsBlockedSample: [`${base}/private`] });
    const byRule = new Map(allResults(result).map((r) => [r.ruleId, r]));
    expect(byRule.get('technical-robots-txt-exists')?.status).toBe('pass');
    expect(byRule.get('technical-robots-txt-valid')?.status).not.toBe('not-measured');
  }, 30000);

  /** A two-link site whose robots.txt answers with `robots` */
  async function site(robots: (res: http.ServerResponse) => void) {
    const requests: string[] = [];
    const base = await serve((req, res) => {
      requests.push(req.url ?? '');
      if (req.url === '/robots.txt') return robots(res);
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(
        `<!doctype html><html lang="en"><head><title>Robots fixture page</title></head><body><h1>x</h1>` +
          `<p>${'Words on the page. '.repeat(30)}</p><a href="/public">p</a> <a href="/private">x</a></body></html>`
      );
    });
    return { base, requests };
  }

  it('is still read with respect_robots off, and the checks still judge it', async () => {
    const { base, requests } = await site((res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('User-agent: *\nDisallow: /private\n');
    });
    const result = await new Auditor({ measureCwv: false, respectRobots: false, externalLinks: { enabled: false } }).auditWithCrawl(`${base}/`, 5, 1);
    expect(requests.filter((r) => r === '/robots.txt')).toHaveLength(1);
    expect(requests).toContain('/private');
    expect(result.coverage?.robotsBlocked ?? 0).toBe(0);
    const exists = allResults(result).find((r) => r.ruleId === 'technical-robots-txt-exists');
    expect(exists?.status).toBe('pass');
  }, 30000);

  it('crawls as if absent when robots.txt answers 503, and reports the answer from the one reading', async () => {
    const { base, requests } = await site((res) => void res.writeHead(503).end());
    const result = await new Auditor({ measureCwv: false, externalLinks: { enabled: false } }).auditWithCrawl(`${base}/`, 5, 1);
    expect(requests).toContain('/private');
    expect(requests.filter((r) => r === '/robots.txt')).toHaveLength(1);
    expect(result.coverage?.robotsTxtProblem).toEqual({ url: `${base}/robots.txt`, problem: 'HTTP 503' });
    // The file's own check reports the status it got, as it always has
    const exists = allResults(result).filter((r) => r.ruleId === 'technical-robots-txt-exists');
    expect(exists.length).toBeGreaterThan(0);
    for (const r of exists) expect(r.message).toContain('HTTP 503');
  }, 30000);

  it('says it is waiting while a robots.txt 429 is waited out', async () => {
    let robotsHits = 0;
    const { base } = await site((res) => {
      if (robotsHits++ === 0) return void res.writeHead(429, { 'retry-after': '1' }).end();
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('User-agent: *\nAllow: /\n');
    });
    const waits: CrawlWaiting[] = [];
    await new Auditor({ measureCwv: false, externalLinks: { enabled: false }, onWaiting: (w) => void waits.push(w) }).auditWithCrawl(`${base}/`, 2, 1);
    expect(robotsHits).toBe(2);
    expect(waits).toContainEqual({ host: new URL(base).host, waitMs: 1000, reason: 'rate-limited', status: 429 });
  }, 30000);

  it('gives a single-page audit the run\'s timeout for robots.txt, not 5 s', async () => {
    const { base } = await site((res) => {
      setTimeout(() => {
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.end('User-agent: *\nAllow: /\n');
      }, 5_500);
    });
    const result = await new Auditor({ measureCwv: false, timeout: 10_000, externalLinks: { enabled: false } }).audit(`${base}/`);
    const exists = allResults(result).find((r) => r.ruleId === 'technical-robots-txt-exists');
    expect(exists?.status).toBe('pass');
  }, 30000);

  it('is built nowhere in the engine but the robots module', () => {
    // Every reader goes through src/crawler/robots.ts; a URL for the file
    // built anywhere else is a second request in waiting
    const building = /\$\{[^}]+\}\/robots\.txt|['"]\/robots\.txt['"]|\+\s*['"]\/robots\.txt/;
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) && !path.endsWith(join('crawler', 'robots.ts'))) {
          if (building.test(readFileSync(path, 'utf8'))) offenders.push(path);
        }
      }
    };
    walk(join(__dirname, '..'));
    expect(offenders).toEqual([]);
  });
});
