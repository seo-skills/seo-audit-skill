import { describe, it, expect } from 'vitest';
import { IdleWorkers } from './idle-workers.js';

const settled = async (promise: Promise<void>): Promise<boolean> => {
  let done = false;
  void promise.then(() => (done = true));
  await new Promise((resolve) => setImmediate(resolve));
  return done;
};

describe('IdleWorkers', () => {
  it('keeps a worker waiting until every one is woken', async () => {
    const idle = new IdleWorkers(undefined);
    const first = idle.wait();
    const second = idle.wait();
    expect(await settled(first)).toBe(false);
    idle.wakeAll();
    expect(await settled(first)).toBe(true);
    expect(await settled(second)).toBe(true);
  });

  it('ends a wait after its time, and at once when the run is cancelled', async () => {
    const cancel = new AbortController();
    const idle = new IdleWorkers(cancel.signal);
    await idle.wait(5);
    const waiting = idle.wait(60_000);
    cancel.abort();
    expect(await settled(waiting)).toBe(true);
  });
});
