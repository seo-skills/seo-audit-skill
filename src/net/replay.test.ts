import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import http from 'node:http';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { chromium } from 'playwright';
import type { Dispatcher } from 'undici';
import { Auditor } from '../audit/auditor.js';
import type { AuditResult } from '../types.js';
import { netFetch } from './fetch.js';
import { runWithNetPolicy } from './policy.js';
import { ReplayMissError } from './replay-miss.js';
import {
  ReplaySession,
  dropUnansweredHarEntries,
  replayManifestPath,
  replayOptionsFromEnv,
  type ReplayMode,
} from './replay.js';
import { UrlService } from './url-service.js';
import { allResults } from '../testing/test-results.js';

const COPYRIGHT_YEAR = 2020;

function page(title: string, links: string[]): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>
<meta name="description" content="A page called ${title}, served to test recording and replay.">
<meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body><h1>${title}</h1><p>${'Words on a page for the audit to read. '.repeat(30)}</p>
${links.map((link) => `<a href="${link}">${link}</a>`).join(' ')}
<footer>&copy; ${COPYRIGHT_YEAR} Fixture</footer></body></html>`;
}

const PAGES: Record<string, string[]> = { '/': ['/a', '/b'], '/a': ['/', '/b'], '/b': ['/'] };

let server: http.Server;
let origin = '';
let requests = 0;
let busyAnswered = 0;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    requests++;
    const url = new URL(req.url ?? '/', 'http://fixture');
    if (url.pathname === '/robots.txt') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('User-agent: *\nAllow: /\n');
      return;
    }
    if (url.pathname === '/cookies') {
      res.writeHead(200, { 'content-type': 'text/plain', 'set-cookie': ['first=1; Path=/', 'second=2; Path=/'] });
      res.end('two cookies');
      return;
    }
    if (url.pathname === '/busy') {
      // Rate limited on the first request only
      busyAnswered++;
      res.writeHead(busyAnswered === 1 ? 429 : 200, { 'content-type': 'text/plain' });
      res.end(busyAnswered === 1 ? 'slow down' : 'here it is');
      return;
    }
    if (url.pathname === '/blocking') {
      // A parser-blocking script whose request gets no response at all
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(page('Blocking', []).replace('</head>', '<script src="/no-answer.js"></script></head>'));
      return;
    }
    if (url.pathname === '/no-answer.js') {
      req.socket.destroy();
      return;
    }
    if (url.pathname === '/slow') {
      // Half now, half later, so a reader can stop in between
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.write('x'.repeat(64 * 1024));
      setTimeout(() => res.end('y'.repeat(64 * 1024)), 300);
      return;
    }
    const links = PAGES[url.pathname];
    if (!links) {
      res.writeHead(404, { 'content-type': 'text/html' });
      res.end('<html><head><title>Not found</title></head><body>Not found</body></html>');
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(page(`Page ${url.pathname}`, links));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

let home: string;
let dir: string;
const savedHome = process.env.SEOMATOR_HOME;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'seomator-replay-home-'));
  dir = mkdtempSync(join(tmpdir(), 'seomator-replay-rec-'));
  process.env.SEOMATOR_HOME = home;
});

afterEach(() => {
  if (savedHome === undefined) delete process.env.SEOMATOR_HOME;
  else process.env.SEOMATOR_HOME = savedHome;
  rmSync(home, { recursive: true, force: true });
  rmSync(dir, { recursive: true, force: true });
});

function auditor(mode: ReplayMode, measureCwv = false): Auditor {
  return new Auditor({ measureCwv, replay: { mode, dir } });
}

async function crawl(mode: ReplayMode): Promise<{ result: AuditResult; auditor: Auditor }> {
  const run = auditor(mode);
  const result = await run.auditWithCrawl(`${origin}/`, 5, 2);
  return { result, auditor: run };
}

/** Every verdict as one comparable line */
function verdicts(result: AuditResult): string[] {
  return allResults(result)
    .map((r) => `${r.details?.pageUrl} ${r.ruleId} ${r.status} ${r.score} ${r.message}`)
    .sort();
}

function resultFor(result: AuditResult, ruleId: string, pageUrl: string) {
  return allResults(result).find((r) => r.ruleId === ruleId && r.details?.pageUrl === pageUrl);
}

/** Remove recorded responses whose URL matches */
function forget(match: (url: string) => boolean): void {
  const file = join(dir, 'http.json');
  const entries = JSON.parse(readFileSync(file, 'utf8')) as Array<{ snapshot: { request: { url: string } } }>;
  writeFileSync(file, JSON.stringify(entries.filter((entry) => !match(entry.snapshot.request.url))));
}

const replayPolicy = (session: ReplaySession) => ({ blockPrivate: false, allowHosts: new Set<string>(), replay: session });

describe('replay', () => {
  it('plays a crawl back with no request, and two playbacks agree', async () => {
    const recorded = await crawl('record');
    expect(recorded.auditor.getReplayManifest()?.misses).toEqual([]);
    const before = requests;

    const first = await crawl('playback');
    const second = await crawl('playback');

    expect(requests).toBe(before);
    expect(first.auditor.getReplayManifest()).toEqual(second.auditor.getReplayManifest());
    expect(first.auditor.getReplayManifest()).toMatchObject({ mode: 'playback', recordings: dir, render: false, misses: [] });
    expect(verdicts(first.result)).toEqual(verdicts(second.result));
    // Same responses, same clock, same probe token, same timings
    expect(verdicts(first.result)).toEqual(verdicts(recorded.result));
  });

  it('reports a request with no recording as replay-miss, never as an HTTP status', async () => {
    await crawl('record');
    forget((url) => url === `${origin}/a` || url.includes('nonexistent'));
    const before = requests;

    const { result, auditor: run } = await crawl('playback');

    expect(requests).toBe(before);
    // The page fetch failed, and the crawl went on without it
    expect(result.coverage).toMatchObject({ attempted: 3, measured: 2, failed: 1 });
    const misses = run.getReplayManifest()?.misses ?? [];
    expect(misses.find((m) => m.method === 'GET' && m.url === `${origin}/a`)?.purposes).toContain('page');
    // The 404 probe missed: the rule took no reading, it did not see a 404
    expect(misses.find((m) => m.url.includes('nonexistent'))?.purposes).toEqual(['rule']);
    const probe = resultFor(result, 'technical-404-page', `${origin}/`);
    expect(probe).toMatchObject({ status: 'not-measured', reason: 'could-not-verify' });
    expect(probe?.message).toContain('replay-miss');
  });

  it('takes the clock, probe token and page timings from the recording', async () => {
    const recorded = await crawl('record');
    // Recorded today, so a 2020 copyright line is stale
    expect(resultFor(recorded.result, 'content-stale-copyright', `${origin}/`)?.status).not.toBe('pass');

    const runFile = join(dir, 'run.json');
    const run = JSON.parse(readFileSync(runFile, 'utf8'));
    run.startedAt = Date.UTC(COPYRIGHT_YEAR, 5, 1);
    run.responseTimes[`${origin}/`] = 4321;
    writeFileSync(runFile, JSON.stringify(run));

    const { result } = await crawl('playback');
    expect(resultFor(result, 'content-stale-copyright', `${origin}/`)?.status).toBe('pass');
    expect(resultFor(result, 'perf-response-time', `${origin}/`)?.message).toContain('4321ms');
    expect(resultFor(result, 'technical-404-page', `${origin}/`)?.status).not.toBe('not-measured');
  });

  it('fails a playback fetch with ReplayMissError naming the URL and the folder', async () => {
    writeFileSync(join(dir, 'http.json'), '[]');
    const session = await ReplaySession.open({ mode: 'playback', dir }, { blockPrivate: false, allowHosts: new Set() });
    const before = requests;

    const error = await runWithNetPolicy(replayPolicy(session), () => netFetch(`${origin}/nowhere`)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ReplayMissError);
    expect(error).toMatchObject({ code: 'replay-miss', method: 'GET', url: `${origin}/nowhere`, recordings: dir });

    const info = await runWithNetPolicy(replayPolicy(session), () => new UrlService().get(`${origin}/elsewhere`));
    expect(info.failure).toBe('replay-miss');
    expect(info.status).not.toBe(404);

    expect(requests).toBe(before);
    const manifest = await session.finish();
    expect(manifest.misses).toContainEqual({ method: 'GET', url: `${origin}/nowhere`, purposes: ['run'] });
    expect(manifest.misses).toContainEqual({ method: 'HEAD', url: `${origin}/elsewhere`, purposes: ['run'] });
  });

  it('keeps every value of a repeated header, and refetches a body cut short when recording', async () => {
    const record = await ReplaySession.open({ mode: 'record', dir }, { blockPrivate: false, allowHosts: new Set() });
    await runWithNetPolicy(replayPolicy(record), async () => {
      await (await netFetch(`${origin}/cookies`)).text();
      const cut = await netFetch(`${origin}/slow`);
      const reader = cut.body!.getReader();
      await reader.read();
      await reader.cancel();
      const beforeWhole = requests;
      expect((await (await netFetch(`${origin}/slow`)).text()).length).toBe(128 * 1024);
      expect(requests).toBe(beforeWhole + 1);
    });
    await record.finish();

    const before = requests;
    const playback = await ReplaySession.open({ mode: 'playback', dir }, { blockPrivate: false, allowHosts: new Set() });
    await runWithNetPolicy(replayPolicy(playback), async () => {
      expect((await netFetch(`${origin}/cookies`)).headers.getSetCookie()).toEqual(['first=1; Path=/', 'second=2; Path=/']);
      expect((await (await netFetch(`${origin}/slow`)).text()).length).toBe(128 * 1024);
    });
    expect(requests).toBe(before);
  });

  // Node hands a dispatcher one kind of fetch handler or the other, by its
  // version; both are tested on each, so no version's fetch is left waiting
  it.each(['onHeaders', 'onResponseStart'] as const)('records and plays back through a handler with %s', async (kind) => {
    const ask = (session: ReplaySession) =>
      new Promise<{ status: number; cookies: string[]; body: string }>((resolve, reject) => {
        const answer = { status: 0, cookies: [] as string[], body: '' };
        const start = (status: number, raw: unknown) => {
          const headers = (raw as Buffer[]).map((value) => value.toString('latin1'));
          answer.status = status;
          answer.cookies = headers.filter((_, i) => i % 2 === 1 && headers[i - 1].toLowerCase() === 'set-cookie');
        };
        const handler: Dispatcher.DispatchHandler =
          kind === 'onHeaders'
            ? {
                onConnect() {},
                onHeaders: (status, headers) => (start(status, headers), true),
                onData: (chunk) => ((answer.body += chunk), true),
                onComplete: () => resolve(answer),
                onError: reject,
              }
            : {
                onRequestStart() {},
                onResponseStart: (controller, status) => start(status, controller.rawHeaders),
                onResponseData: (_controller, chunk) => void (answer.body += chunk),
                onResponseEnd: () => resolve(answer),
                onResponseError: (_controller, error) => reject(error),
              };
        session.dispatch({ origin, path: '/cookies', method: 'GET' }, handler);
      });
    const expected = { status: 200, cookies: ['first=1; Path=/', 'second=2; Path=/'], body: 'two cookies' };

    const record = await ReplaySession.open({ mode: 'record', dir }, { blockPrivate: false, allowHosts: new Set() });
    expect(await ask(record)).toEqual(expected);
    await record.finish();
    const before = requests;
    const playback = await ReplaySession.open({ mode: 'playback', dir }, { blockPrivate: false, allowHosts: new Set() });
    expect(await ask(playback)).toEqual(expected);
    expect(requests).toBe(before);
  });

  it('asks again for a rate-limited response when recording, and keeps the one that got through', async () => {
    busyAnswered = 0;
    const record = await ReplaySession.open({ mode: 'record', dir }, { blockPrivate: false, allowHosts: new Set() });
    await runWithNetPolicy(replayPolicy(record), async () => {
      expect((await netFetch(`${origin}/busy`)).status).toBe(429);
      expect((await netFetch(`${origin}/busy`)).status).toBe(200);
      // Now answered from the recording
      expect((await netFetch(`${origin}/busy`)).status).toBe(200);
    });
    await record.finish();
    expect(busyAnswered).toBe(2);

    const playback = await ReplaySession.open({ mode: 'playback', dir }, { blockPrivate: false, allowHosts: new Set() });
    const response = await runWithNetPolicy(replayPolicy(playback), () => netFetch(`${origin}/busy`));
    expect([response.status, await response.text()]).toEqual([200, 'here it is']);
    expect(busyAnswered).toBe(2);
  });

  it('refuses a request outside a replayed run when playback is asked for', async () => {
    const saved = { mode: process.env.SEOMATOR_REPLAY, dir: process.env.SEOMATOR_REPLAY_DIR };
    process.env.SEOMATOR_REPLAY = 'playback';
    process.env.SEOMATOR_REPLAY_DIR = dir;
    const before = requests;
    try {
      await expect(netFetch(`${origin}/`)).rejects.toMatchObject({ code: 'replay-miss', url: `${origin}/`, recordings: dir });
    } finally {
      if (saved.mode === undefined) delete process.env.SEOMATOR_REPLAY;
      else process.env.SEOMATOR_REPLAY = saved.mode;
      if (saved.dir === undefined) delete process.env.SEOMATOR_REPLAY_DIR;
      else process.env.SEOMATOR_REPLAY_DIR = saved.dir;
    }
    expect(requests).toBe(before);
  });

  it('drops the HAR entries that got no response, and leaves a HAR without any alone', () => {
    const file = join(dir, 'render.har');
    const entry = (url: string, status: number) => ({ request: { method: 'GET', url }, response: { status } });
    writeFileSync(file, JSON.stringify({ log: { entries: [entry('https://a.test/', 200), entry('https://a.test/open.js', -1), entry('https://a.test/beacon', 0), entry('https://a.test/moved', 301)] } }));

    expect(dropUnansweredHarEntries(file)).toEqual([
      { method: 'GET', url: 'https://a.test/open.js' },
      { method: 'GET', url: 'https://a.test/beacon' },
    ]);
    const kept = JSON.parse(readFileSync(file, 'utf8')).log.entries.map((e: { request: { url: string } }) => e.request.url);
    expect(kept).toEqual(['https://a.test/', 'https://a.test/moved']);

    const before = readFileSync(file, 'utf8');
    expect(dropUnansweredHarEntries(file)).toEqual([]);
    expect(readFileSync(file, 'utf8')).toBe(before);
    expect(dropUnansweredHarEntries(join(dir, 'none.har'))).toEqual([]);
  });

  it('writes the manifest beside the report file', () => {
    expect(replayManifestPath('/tmp/out/base1.json')).toBe('/tmp/out/base1.replay-manifest.json');
    expect(replayManifestPath('report')).toBe('report.replay-manifest.json');
  });

  it('reads its settings from the environment, and refuses a half-set one', () => {
    expect(replayOptionsFromEnv({})).toBeUndefined();
    expect(replayOptionsFromEnv({ SEOMATOR_REPLAY: 'playback', SEOMATOR_REPLAY_DIR: dir })).toEqual({ mode: 'playback', dir });
    expect(() => replayOptionsFromEnv({ SEOMATOR_REPLAY: 'replay', SEOMATOR_REPLAY_DIR: dir })).toThrow(/record.*playback/);
    expect(() => replayOptionsFromEnv({ SEOMATOR_REPLAY: 'record' })).toThrow(/SEOMATOR_REPLAY_DIR/);
  });

  it('leaves a live run alone', async () => {
    const live = new Auditor({ measureCwv: false });
    await live.auditWithCrawl(`${origin}/`, 2, 1);
    expect(live.getReplayManifest()).toBeUndefined();
    expect(existsSync(join(dir, 'http.json'))).toBe(false);
  });
});

const hasChromium = (() => {
  try {
    return existsSync(chromium.executablePath());
  } catch {
    return false;
  }
})();

describe.skipIf(!hasChromium)('replay of a browser render', () => {
  it('serves the render from its HAR, with no request', async () => {
    const recorded = await auditor('record', true).audit(`${origin}/`);
    expect(recorded.categoryResults.length).toBeGreaterThan(0);
    expect(readdirSync(join(dir, 'render')).filter((name) => name.endsWith('.har'))).toHaveLength(1);
    const before = requests;

    const first = auditor('playback', true);
    const one = await first.audit(`${origin}/`);
    const second = auditor('playback', true);
    const two = await second.audit(`${origin}/`);

    expect(requests).toBe(before);
    expect(first.getReplayManifest()).toEqual(second.getReplayManifest());
    expect(first.getReplayManifest()).toMatchObject({ render: true, misses: [] });
    // The timing rules scripts/verdict-diff.mjs leaves out of replayed renders
    const timing = (line: string) => /\scwv-|\s(perf-response-time|perf-lcp-subparts|perf-cls-unsized-image)\s/.test(line);
    expect(verdicts(one).filter((line) => !timing(line))).toEqual(verdicts(two).filter((line) => !timing(line)));
  }, 60_000);

  it('lists a render with no HAR as a miss, and the audit goes on without it', async () => {
    await auditor('record', true).audit(`${origin}/`);
    rmSync(join(dir, 'render'), { recursive: true, force: true });
    const before = requests;

    const run = auditor('playback', true);
    const result = await run.audit(`${origin}/`);

    expect(requests).toBe(before);
    expect(result.categoryResults.length).toBeGreaterThan(0);
    expect(run.getReplayManifest()?.misses).toEqual([{ method: 'GET', url: `${origin}/`, purposes: ['render'] }]);
  }, 60_000);

  it('aborts a request that got no response when recorded, instead of leaving the render waiting', async () => {
    const noAnswer = { method: 'GET', url: `${origin}/no-answer.js`, purposes: ['render'] };
    const recording = auditor('record', true);
    await recording.audit(`${origin}/blocking`);
    const [har] = readdirSync(join(dir, 'render')).filter((name) => name.endsWith('.har'));
    const recorded = JSON.parse(readFileSync(join(dir, 'render', har), 'utf8')).log.entries as Array<{ request: { url: string } }>;
    expect(recorded.map((entry) => entry.request.url)).not.toContain(noAnswer.url);
    expect(recording.getReplayManifest()?.misses).toEqual([noAnswer]);
    const before = requests;

    const run = auditor('playback', true);
    const result = await run.audit(`${origin}/blocking`);

    expect(requests).toBe(before);
    // Aborted as a miss: a render left waiting on it would have timed out
    // and closed the page, which is not a miss
    expect(run.getReplayManifest()?.misses).toEqual([noAnswer]);
    const failed = resultFor(result, 'js-failed-requests', `${origin}/blocking`);
    expect(failed?.status).toBe('fail');
    expect(failed?.message).toContain('/no-answer.js');
  }, 60_000);
});
