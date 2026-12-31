/**
 * The pace of one host, asked directly: how long a 429 or 503 is waited out,
 * when the host is slowed down and eased again, when it is given up.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { HostPacing, type PacingOptions } from './host-pacing.js';
import { CrawlScope } from './scope.js';
import { ANSWERS_TO_EASE, HOST_FAILURE_LIMIT, MAX_ADAPTIVE_DELAY_MS } from './crawl-limits.js';

const URL_A = 'https://example.com/a';
const HOST = 'example.com';

function pacing(options: PacingOptions = {}, crawled: string[] = [HOST]): HostPacing {
  const scope = new CrawlScope();
  scope.settle(HOST);
  const made = new HostPacing(options, scope, (host) => crawled.includes(host));
  made.reset();
  return made;
}

afterEach(() => vi.restoreAllMocks());

describe('backing off', () => {
  it('waits the Retry-After, no longer than the cap', () => {
    const waits: number[] = [];
    const made = pacing({ maxRetryAfterMs: 4_000, onWaiting: ({ waitMs }) => waits.push(waitMs) });
    expect(made.backOff(URL_A, 429, '2', 1)).toBe(2_000);
    expect(made.backOff(URL_A, 429, '90', 2)).toBe(4_000);
    expect(waits).toEqual([2_000, 4_000]);
    expect(made.state(HOST).lastRetryAfterS).toBe(90);
  });

  it('without one, doubles from the base within 20% either way, up to the ceiling', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const made = pacing({ backoffBaseMs: 1_000 });
    expect(made.backOff(URL_A, 429, undefined, 1)).toBe(1_000);
    expect(made.backOff(URL_A, 429, undefined, 3)).toBe(4_000);
    expect(made.backOff(URL_A, 429, undefined, 30)).toBe(MAX_ADAPTIVE_DELAY_MS);
  });

  it('holds the host until the wait is over', () => {
    const made = pacing();
    const before = Date.now();
    made.backOff(URL_A, 429, '3', 1);
    expect(made.earliestStart('https://example.com/other')).toBeGreaterThanOrEqual(before + 3_000);
    expect(made.earliestStart('https://elsewhere.test/')).toBeLessThan(before + 3_000);
  });

  it('slows the host down at every second 429, and a success starts the count again', () => {
    const made = pacing({ backoffBaseMs: 1_000 });
    made.backOff(URL_A, 429, '0', 1);
    expect(made.state(HOST).extraDelayMs).toBe(0);
    made.backOff(URL_A, 429, '0', 2);
    expect(made.state(HOST).extraDelayMs).toBe(1_000);
    made.noteSuccess(HOST, true);
    made.backOff(URL_A, 429, '0', 1);
    // The delay already added stays; the next one needs two more in a row
    expect(made.state(HOST).extraDelayMs).toBe(1_000);
    made.backOff(URL_A, 429, '0', 2);
    expect(made.state(HOST).extraDelayMs).toBe(2_000);
  });

  it('counts a 503 once for each URL', () => {
    const made = pacing({ backoffBaseMs: 1_000 });
    made.backOff(URL_A, 503, '0', 1);
    made.backOff(URL_A, 503, '0', 2);
    made.backOff(URL_A, 503, '0', 3);
    expect(made.state(HOST).extraDelayMs).toBe(0);
    made.backOff('https://example.com/b', 503, '0', 1);
    expect(made.state(HOST).extraDelayMs).toBe(1_000);
  });
});

describe('a 429 to a link check', () => {
  const pause = (made: HostPacing, status = 429, url = URL_A): void => made.pace.pause(url, Date.now(), status);

  it('leaves a gap between the checks after it, twice as long at each further one', () => {
    const made = pacing({ backoffBaseMs: 8_000 });
    expect(made.pace.gapMs(URL_A)).toBe(0);
    pause(made);
    expect(made.pace.gapMs(URL_A)).toBe(1_000);
    pause(made);
    expect(made.pace.gapMs(URL_A)).toBe(2_000);
  });

  it('counts refusals of checks under way together once', () => {
    const made = pacing({ backoffBaseMs: 8_000 });
    made.pace.pause(URL_A, Date.now() + 5_000, 429);
    made.pace.pause('https://example.com/b', Date.now() + 5_000, 429);
    expect(made.pace.gapMs(URL_A)).toBe(1_000);
  });

  it('is over once enough checks are answered, and later the next time', () => {
    const made = pacing({ backoffBaseMs: 8_000 });
    pause(made);
    for (let n = 1; n < ANSWERS_TO_EASE; n++) made.pace.answered(URL_A);
    expect(made.pace.gapMs(URL_A)).toBe(1_000);
    made.pace.answered(URL_A);
    expect(made.pace.gapMs(URL_A)).toBe(0);
    pause(made);
    for (let n = 1; n <= ANSWERS_TO_EASE; n++) made.pace.answered(URL_A);
    expect(made.pace.gapMs(URL_A)).toBe(1_000);
  });

  it('is not a 503, which may be about one page, nor a host the crawl does not cover', () => {
    const made = pacing({ backoffBaseMs: 8_000 });
    pause(made, 503);
    pause(made, 429, 'https://elsewhere.test/x');
    expect(made.pace.gapMs(URL_A)).toBe(0);
    expect(made.pace.gapMs('https://elsewhere.test/x')).toBe(0);
  });
});

describe('a cancelled run', () => {
  it('ends the wait for a pause at once', async () => {
    const run = new AbortController();
    const made = pacing({ signal: run.signal });
    made.pace.pause(URL_A, Date.now() + 1_500, 503);
    setTimeout(() => run.abort(), 20);
    const started = Date.now();
    await expect(made.pace.turn(URL_A)).rejects.toThrow();
    // It used to go round without sleeping until the pause was over
    expect(Date.now() - started).toBeLessThan(700);
  });
});

describe('giving a host up', () => {
  it('after the limit of failed pages in a row, not before, and not when one answered between', () => {
    const made = pacing();
    for (let page = 1; page < HOST_FAILURE_LIMIT; page++) made.noteFailure(HOST);
    expect(made.state(HOST).abandoned).toBe(false);
    made.noteSuccess(HOST, true);
    for (let page = 1; page < HOST_FAILURE_LIMIT; page++) made.noteFailure(HOST);
    expect(made.state(HOST).abandoned).toBe(false);
    made.noteFailure(HOST);
    expect(made.state(HOST).abandoned).toBe(true);
  });
});

describe('the gap for requests that are not pages', () => {
  it("is the settled host's Crawl-delay, for its www form too, and nothing for a host the crawl does not cover", () => {
    const made = pacing();
    made.settle(HOST);
    made.crawlDelayMs = 2_000;
    expect(made.pace.gapMs('https://example.com/x')).toBe(2_000);
    expect(made.pace.gapMs('http://www.example.com/x')).toBe(2_000);
    expect(made.pace.gapMs('https://cdn.elsewhere.test/x')).toBe(0);
    expect(made.crawlDelayOf(HOST)).toBe(2_000);
    expect(made.crawlDelayOf('cdn.elsewhere.test')).toBe(0);
  });

  it('a new crawl forgets the hosts and keeps no settled host', () => {
    const made = pacing();
    made.settle(HOST);
    made.crawlDelayMs = 2_000;
    made.noteFailure(HOST);
    made.reset();
    expect(made.known(HOST)).toBeUndefined();
    expect(made.pace.gapMs('https://example.com/x')).toBe(0);
  });
});

describe('a pause past the time limit', () => {
  it('ends with it: no turn is waited for that comes after', async () => {
    const made = pacing({ deadline: Date.now() + 200 });
    made.pace.pause(URL_A, Date.now() + 5_000, 503);
    const started = Date.now();
    expect(await made.pace.turn(URL_A)).toBe(false);
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it('is waited out when it ends before', async () => {
    const made = pacing({ deadline: Date.now() + 2_000 });
    made.pace.pause(URL_A, Date.now() + 60, 503);
    const started = Date.now();
    expect(await made.pace.turn(URL_A)).toBe(true);
    expect(Date.now() - started).toBeGreaterThanOrEqual(50);
  });
});
