/** "Restart without the delay" asks the server for the run it stopped, with one thing changed. */
import { expect, it } from 'vitest';
import { DEFAULT_CAPABILITIES, normalizeRunArgs } from '../../src/dashboard/audit-session.js';
import { parseRunArgs } from '../../src/dashboard/run-api.js';
import { rateLimit, withoutCrawlDelay } from './run-waits.js';

it('repeats what the run was asked for, in a request the server takes', () => {
  const url = 'https://shop.test/';
  const asked = { url, crawl: true, maxPages: 40, categories: ['core'], hosts: ['blog.shop.test'], refresh: true };
  for (const more of [{}, { maxDuration: 600 }]) {
    const run = normalizeRunArgs({ ...asked, ...more }, DEFAULT_CAPABILITIES);
    const config = { file: '~/shop/seomator.toml', settings: {} };
    // Over HTTP, as the browser sends it
    const body = JSON.parse(JSON.stringify({ url, ...withoutCrawlDelay({ ...run, config }) })) as Record<string, unknown>;
    expect(normalizeRunArgs(parseRunArgs(body), DEFAULT_CAPABILITIES)).toEqual({ ...run, ignoreCrawlDelay: true });
  }
});

it('says which host is waited for, why, and when it is asked again', () => {
  const until = '2026-01-01T00:01:00.000Z';
  const now = Date.parse('2026-01-01T00:00:15.000Z');
  expect(rateLimit({ waiting: { host: 'x.test', reason: 'rate-limited', status: 429, until } }, now)).toEqual({
    sentence: 'x.test asked to slow down (HTTP 429). Asking again in 45s.',
    announced: 'x.test asked to slow down (HTTP 429); waiting before asking again',
  });
  const silent = rateLimit({ waiting: { host: 'y.test', reason: 'no-answer', unanswered: 2, until } }, now);
  // The count changes with each link; what a screen reader says does not
  expect(silent).toEqual({ sentence: 'y.test does not answer (2 links so far).', announced: 'Waiting: y.test does not answer' });
  expect(rateLimit({ waiting: { host: 'x.test', reason: 'pace', gapMs: 10_000, until } }, now)?.sentence).toBe('x.test is asked once every 10 s.');
});
