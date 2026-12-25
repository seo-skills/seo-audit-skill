/** Waiting for a SQLite file another process has locked. */

export interface BusyRetryOptions {
  /** Total attempts including the first. Default 20 (≈10 s at 500 ms). */
  attempts?: number;
  /** Pause between attempts in milliseconds. Default 500. */
  delayMs?: number;
  /** Injectable pause, for tests */
  sleep?: (ms: number) => void;
}

export function isBusy(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return code === 'SQLITE_BUSY' || code === 'SQLITE_BUSY_SNAPSHOT' || code === 'SQLITE_LOCKED';
}

function blockingSleep(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Run a write, retrying while SQLite reports the file busy.
 *
 * `busy_timeout` is set to 500 ms on every connection; that covers a checkpoint
 * or a short write. A dashboard save that runs for seconds needs more, and
 * these retries give it up to ten seconds by default before the error reaches
 * the user.
 */
export function withBusyRetry<T>(fn: () => T, options: BusyRetryOptions = {}): T {
  const attempts = Math.max(1, options.attempts ?? 20);
  const delayMs = options.delayMs ?? 500;
  const sleep = options.sleep ?? blockingSleep;

  for (let attempt = 1; ; attempt++) {
    try {
      return fn();
    } catch (error) {
      if (!isBusy(error) || attempt >= attempts) throw error;
      sleep(delayMs);
    }
  }
}
