/**
 * The time limit and the cancel signal of one desktop render.
 *
 * Kept apart from the fetcher, and free of Electron, so a unit test can drive
 * it with a render that never finishes. The limit itself, and how a render
 * that went over it is reported, are the CLI's: `src/render/time-limit.ts`.
 */

import { AuditAbortedError, throwIfAborted } from '@core/shared/errors.js';
import { RenderCrashError, RenderTimeLimitError } from '@core/render/time-limit.js';

/** What a render is doing, and how its window reports a crash */
export interface RenderProgress {
  /** Reads after "while": what a stopped render was doing */
  step: string;
  /** Call when the page's process is gone: calls waiting on it never return */
  crashed: () => void;
}

export interface RenderBounds {
  /** Longest the whole render may take */
  limitMs: number;
  /** Cancels the render */
  signal?: AbortSignal;
  /** Always called once; `finished` is false when the page was left mid-render and may still be busy */
  close: (finished: boolean) => void;
}

/**
 * Run `render` until it finishes, the limit passes, its page crashes or the
 * audit is cancelled, whichever is first, then close its window.
 *
 * Leaving the render behind is the only way out of a page whose main thread
 * never yields: no call into such a page is ever answered.
 */
export async function boundedRender<T>(
  render: (progress: RenderProgress) => Promise<T>,
  { limitMs, signal, close }: RenderBounds
): Promise<T> {
  const progress: RenderProgress = { step: 'opening a window', crashed: () => {} };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  const stopped = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new RenderTimeLimitError(limitMs, progress.step)), limitMs);
    progress.crashed = () => reject(new RenderCrashError(progress.step));
    onAbort = () => reject(new AuditAbortedError());
    signal?.addEventListener('abort', onAbort, { once: true });
  });
  let finished = false;
  try {
    throwIfAborted(signal);
    const result = await Promise.race([render(progress), stopped]);
    finished = true;
    return result;
  } finally {
    clearTimeout(timer);
    if (onAbort) signal?.removeEventListener('abort', onAbort);
    close(finished);
  }
}

/**
 * Bound one navigation. `loadURL` has no timeout of its own and waits for the
 * load event, which a page with one unanswered request never fires. The error
 * has the name Playwright gives its own, which is how `renderProblem` tells a
 * page that did not finish loading from one that failed.
 */
export async function loadWithin(load: Promise<unknown>, timeoutMs: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error(`Navigation timeout of ${timeoutMs} ms exceeded`);
      error.name = 'TimeoutError';
      reject(error);
    }, timeoutMs);
  });
  try {
    await Promise.race([load, expired]);
  } finally {
    clearTimeout(timer);
  }
}
