/**
 * The first request of a run. Nothing can be audited without its answer, so
 * one that broke off or timed out is sent once more before the run ends.
 */
import { findPrivateAddressError } from '../net/address.js';
import { codeOf, findBodyReadError } from '../net/failure-words.js';
import { proxyFailure } from '../net/proxy.js';
import { currentReplay } from '../net/replay.js';
import { AuditError, rethrowIfAborted, throwIfAborted, waitUnlessAborted } from '../shared/errors.js';
import { NO_ANSWER_WAIT_MS } from './crawl-limits.js';

/** A connection that timed out, or that broke. A refusal, a name without a record or a bad certificate is an answer of its own */
const PASSING_CODES = new Set([
  'ECONNRESET',
  'ECONNABORTED',
  'EPIPE',
  'ETIMEDOUT',
  'UND_ERR_SOCKET',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
]);

/** Whether the same request may well be answered a moment later */
function mayPass(error: unknown): boolean {
  if (error instanceof AuditError) return error.code === 'timeout';
  // Through a proxy it is the proxy that did not answer
  if (findPrivateAddressError(error) || proxyFailure((error as Error | undefined)?.cause)) return false;
  const body = findBodyReadError(error);
  if (body) return body.problem === 'cut-short' || body.problem === 'stalled';
  return PASSING_CODES.has(codeOf(error));
}

/**
 * Fetch a run's start page, and once more after a short wait when no answer
 * came. The second failure is the caller's, and so is a first one that would
 * come back the same.
 *
 * @param options.waitMs - The run's delay between requests, when it is longer than the wait
 * @param options.stopAt - No second request starts after this time (epoch ms)
 */
export async function fetchStartPage<T>(
  ask: () => Promise<T>,
  options: { signal?: AbortSignal; waitMs?: number; stopAt?: number } = {}
): Promise<T> {
  try {
    return await ask();
  } catch (error) {
    rethrowIfAborted(error, options.signal);
    const waitMs = Math.max(NO_ANSWER_WAIT_MS, options.waitMs ?? 0);
    const isLate = options.stopAt !== undefined && Date.now() + waitMs >= options.stopAt;
    // A recording gives the same answer each time
    if (isLate || !mayPass(error) || currentReplay()?.mode === 'playback') throw error;
    await waitUnlessAborted(waitMs, options.signal);
    throwIfAborted(options.signal);
    return ask();
  }
}
