/**
 * A run's state, sent to a window or a browser tab no more often than it can
 * be drawn.
 *
 * The session has a new state after every rule on every page. The end of a
 * 10,000-page crawl makes hundreds of thousands of them in a minute or two, and
 * a window that was sent each one did not answer until it had gone through
 * them all. Each state is the whole state, so those between two sends are
 * not missed.
 */
import type { AuditSession, RunState } from './audit-session.js';

/** The least time between two sends, in milliseconds */
export const STATE_GAP_MS = 100;

/**
 * Follow a session's state: at once when a run starts, ends or enters another
 * phase, otherwise the latest state every {@link STATE_GAP_MS}.
 *
 * @returns Stops it
 */
export function followState(session: Pick<AuditSession, 'subscribe'>, send: (state: RunState) => void): () => void {
  let sent: RunState | undefined;
  let sentAt = 0;
  let waiting: RunState | undefined;
  let timer: NodeJS.Timeout | undefined;

  const sendNow = (state: RunState): void => {
    clearTimeout(timer);
    timer = undefined;
    waiting = undefined;
    sent = state;
    sentAt = performance.now();
    send(state);
  };

  const unsubscribe = session.subscribe((state) => {
    const turn = state.runId !== sent?.runId || state.status !== sent.status || state.phase !== sent.phase;
    const gap = performance.now() - sentAt;
    // Not left to the timer alone: scoring can keep it from firing
    if (turn || gap >= STATE_GAP_MS) return sendNow(state);
    waiting = state;
    timer ??= setTimeout(() => waiting && sendNow(waiting), STATE_GAP_MS - gap);
    timer.unref?.();
  });

  return () => {
    clearTimeout(timer);
    waiting = undefined;
    unsubscribe();
  };
}
