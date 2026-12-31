import { expect, it } from 'vitest';
import { countBodyBytes } from './fetch.js';

it('a body is downloaded no further than the count goes', async () => {
  let sent = 0;
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    pull: (to) => {
      sent += 1000;
      if (sent > 100_000) to.close();
      else to.enqueue(new Uint8Array(1000));
    },
    cancel: () => {
      cancelled = true;
    },
  });
  expect(await countBodyBytes(new Response(body), 5000)).toBe(6000);
  expect(cancelled).toBe(true);
  expect(sent).toBeLessThan(10_000);
});
