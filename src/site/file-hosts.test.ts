/** The pace of one host of the file checks, without requests */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FileHost } from './file-hosts.js';
import { HOST_REFUSED } from './file-words.js';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const host = (lanes: number, gapMs = 0) => new FileHost({ over: new AbortController().signal, until: Date.now() + 3_600_000, lanes, gapMs });
let files = 0;

/** Ask for `n` files one after another, all answered; returns the ms they took */
async function answered(one: FileHost, n: number): Promise<number> {
  const started = Date.now();
  const all = (async () => {
    for (let i = 0; i < n; i++) await one.take(async (round) => one.answered(round));
  })();
  await vi.runAllTimersAsync();
  await all;
  return Date.now() - started;
}
async function refused(one: FileHost, file = `f${files++}`, retryAfterMs: number | null = 0): Promise<void> {
  const asked = one.take(async (round) => one.refused(round, file, retryAfterMs));
  await vi.runAllTimersAsync();
  await asked;
}
/** How many files it lets be asked for at once */
async function atOnce(one: FileHost): Promise<number> {
  let now = 0;
  const ends: Array<() => void> = [];
  const all = Array.from({ length: 9 }, () => one.take(() => new Promise<void>((resolve) => (now++, ends.push(resolve)))));
  await vi.runAllTimersAsync();
  const most = now;
  while (ends.length > 0) {
    ends.shift()!();
    await vi.runAllTimersAsync();
  }
  await Promise.all(all);
  return most;
}

describe('the pace after a 429', () => {
  it('comes back step by step, and not above the one it started with', async () => {
    const one = host(4);
    await refused(one);
    await answered(one, 9);
    expect(await atOnce(one)).toBe(2);
    await answered(one, 1);
    expect(await atOnce(one)).toBe(3);
    await answered(one, 10);
    expect(await atOnce(one)).toBe(4);
    await answered(one, 50);
    expect(await atOnce(one)).toBe(4);
  });

  it('falls again at the next one', async () => {
    const one = host(4);
    await refused(one);
    await answered(one, 40);
    await refused(one);
    await answered(one, 1);
    expect(await atOnce(one)).toBe(2);
  });

  it('takes twice as long to come back when the step up was refused at once', async () => {
    const one = host(2);
    await refused(one);
    await answered(one, 10);
    expect(await atOnce(one)).toBe(2);
    await refused(one);
    await answered(one, 19);
    expect(await atOnce(one)).toBe(1);
    await answered(one, 1);
    expect(await atOnce(one)).toBe(2);
  });

  it('keeps the gap the settings ask for', async () => {
    const one = host(1, 1_000);
    await refused(one);
    await answered(one, 1);
    // Twice the gap for nine more answers, then the one of the settings again
    expect(await answered(one, 5)).toBeGreaterThanOrEqual(9_000);
    await answered(one, 40);
    expect(await answered(one, 5)).toBe(5_000);
  });
});

describe('a file that is refused again', () => {
  it('says nothing about a host that answered others since', async () => {
    const one = host(2);
    await refused(one, 'bad');
    await answered(one, 10);
    for (let i = 0; i < 5; i++) {
      await refused(one, 'bad', 60_000);
      await answered(one, 1);
    }
    expect(one.stopped).toBeNull();
    expect(await atOnce(one)).toBe(2);
  });

  it('gives the pace back that it took, unless another file was refused since', async () => {
    const one = host(4);
    await refused(one, 'bad');
    await answered(one, 2);
    expect(await atOnce(one)).toBe(2);
    await refused(one, 'bad');
    expect(await atOnce(one)).toBe(4);
    await refused(one, 'worse');
    await answered(one, 2);
    await refused(one);
    await answered(one, 2);
    await refused(one, 'worse');
    expect(await atOnce(one)).toBe(1);
  });

  it('is asked for with nothing beside it', async () => {
    const one = host(4);
    const log: string[] = [];
    const ask = (name: string, alone = false) =>
      one.take(async () => {
        log.push(`+${name}`);
        await new Promise((resolve) => setTimeout(resolve, 10));
        log.push(`-${name}`);
      }, alone);
    const all = [ask('a'), ask('b'), ask('again', true), ask('c')];
    await vi.runAllTimersAsync();
    await Promise.all(all);
    expect(log).toEqual(['+a', '+b', '-a', '-b', '+again', '-again', '+c', '-c']);
  });

  it('counts when nothing was answered since', async () => {
    const one = host(2);
    for (let i = 0; i < 4; i++) await refused(one, 'bad');
    expect(one.stopped).toBe(HOST_REFUSED);
  });
});

it('waits half a minute at most, however much time is left', async () => {
  const patient = host(2);
  await refused(patient, 'a', 30_000);
  expect(patient.stopped).toBeNull();
  const far = host(2);
  await refused(far, 'a', 30_001);
  expect(far.stopped).toBe(HOST_REFUSED);
});
