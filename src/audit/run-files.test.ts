/** What a run hands to the file checks: its cancel signal, its pause between requests, and one time limit */
import { expect, it, vi } from 'vitest';
import { RequestAbandonedError, type UrlService } from '../net/url-service.js';
import type { AuditContext, UrlInfo, UrlRequest } from '../types.js';
import { OUT_OF_TIME } from '../site/file-words.js';
import type { RuleSelection } from './rule-selection.js';
import { RunFiles } from './run-files.js';

const files = ['a', 'b', 'c'].map((name) => ({ url: `https://cdn.test/${name}.js`, kind: 'script' as const }));
const page = () => ({ url: 'https://shop.test/', images: [], files }) as unknown as AuditContext;
const rules = { willRun: () => true, optionsFor: () => ({ max_per_page: 200, max_urls: 5000, max_seconds: 10 }) } as unknown as RuleSelection;

async function ask(options: { perHostDelayMs?: number; signal?: AbortSignal; timeout?: number }, limits: { deadline?: number } = {}) {
  const asked: Array<{ at: number; request: UrlRequest }> = [];
  const service = {
    isSite: () => false,
    requestsAtOnce: () => 2,
    get: async (url: string, request: UrlRequest) => {
      asked.push({ at: Date.now(), request });
      return { url, finalUrl: url, status: 200, verdict: 'ok', headers: {}, contentType: null, contentLength: null, bodyBytes: 1 } as UrlInfo;
    },
  } as unknown as UrlService;
  const context = page();
  const started = Date.now();
  await new RunFiles(rules, { perHostDelayMs: 0, timeout: 30_000, respectRobots: true, externalLinks: { enabled: true }, ...options } as never).ask(service, [context], 1000, limits);
  return { asked, started, took: Date.now() - started, context };
}

it('the pause between two requests to a host is the run\'s, when it was raised', async () => {
  const { asked } = await ask({ perHostDelayMs: 300 });
  expect(asked).toHaveLength(3);
  for (const [i, { at }] of asked.slice(1).entries()) expect(at - asked[i]!.at).toBeGreaterThanOrEqual(270);
  // The default one is for pages
  expect((await ask({ perHostDelayMs: 200 })).took).toBeLessThan(150);
});

it('a cancelled run does not wait for the next file', async () => {
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 50);
  const { took } = await ask({ perHostDelayMs: 1500, signal: stop.signal }).catch(() => ({ took: 0 }));
  expect(took).toBeLessThan(1000);
});

it('a file has ten seconds at most, less when the run gives a request less', async () => {
  expect((await ask({})).asked[0]!.request.timeoutMs).toBe(10_000);
  expect((await ask({ timeout: 4000 })).asked[0]!.request.timeoutMs).toBe(4000);
});

/** The time limits of the requests: how long the first file may be waited for, on a host that answers and on one that does not */
async function limitsOf(crawlMs: number | null) {
  vi.useFakeTimers();
  try {
    const ended: Record<string, number> = {};
    const started = Date.now();
    const service = {
      isSite: () => false,
      requestsAtOnce: () => 2,
      get: (url: string, _: UrlRequest, stop: AbortSignal) => {
        if (url.endsWith('a.js') && url.includes('good')) return Promise.resolve({ url, finalUrl: url, status: 200, verdict: 'ok', headers: {}, contentType: null, contentLength: null, bodyBytes: 1 } as UrlInfo);
        return new Promise<UrlInfo>((_resolve, reject) =>
          stop.addEventListener('abort', () => {
            ended[new URL(url).host] = Date.now() - started;
            reject(new RequestAbandonedError());
          })
        );
      },
    } as unknown as UrlService;
    const named = ['good', 'mute'].flatMap((host) => ['a', 'b'].map((name) => ({ url: `https://${host}.test/${name}.js`, kind: 'script' as const })));
    const context = { url: 'https://shop.test/', images: [], files: named } as unknown as AuditContext;
    const done = new RunFiles(rules, { perHostDelayMs: 0, timeout: 30_000, respectRobots: true, externalLinks: { enabled: true } } as never).ask(service, [context], crawlMs, {});
    await vi.advanceTimersByTimeAsync(400_000);
    await done;
    return { good: ended['good.test'], mute: ended['mute.test'] };
  } finally {
    vi.useRealTimers();
  }
}

it('all files have half a minute, or half of the time the pages took; a host that answers nothing a tenth', async () => {
  expect(await limitsOf(null)).toEqual({ good: 30_000, mute: 30_000 });
  expect(await limitsOf(50_000)).toEqual({ good: 30_000, mute: 30_000 });
  expect(await limitsOf(200_000)).toEqual({ good: 100_000, mute: 30_000 });
  expect(await limitsOf(600_000)).toEqual({ good: 300_000, mute: 60_000 });
});

it('ends with the time limit of the run', async () => {
  const late = await ask({}, { deadline: Date.now() - 1 });
  expect(late.asked).toEqual([]);
  expect([...late.context.fileCheck!.results.values()].map(({ reason }) => reason)).toEqual(Array(3).fill(OUT_OF_TIME));
});
