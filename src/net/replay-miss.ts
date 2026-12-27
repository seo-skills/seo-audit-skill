/**
 * A request a replayed run has no recording of. Apart from `replay.ts`, which
 * sends through `fetch.ts`: `netFetch` raises the miss itself for a request
 * made outside a replayed run.
 */

/** A request the recordings have no answer for, in playback */
export class ReplayMissError extends Error {
  readonly code = 'replay-miss';
  constructor(
    readonly method: string,
    readonly url: string,
    readonly recordings: string
  ) {
    super(`replay-miss: no recording of ${method} ${url} in ${recordings}`);
    this.name = 'ReplayMissError';
  }
}

/** The miss in an error's cause chain, if any */
export function findReplayMiss(error: unknown): ReplayMissError | undefined {
  let current: unknown = error;
  for (let depth = 0; current && depth < 5; depth++) {
    if (current instanceof ReplayMissError) return current;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}
