import type { AuditContext } from '../../types.js';
import { TTFB_GOOD_MS, TTFB_POOR_MS } from './ttfb-thresholds.js';

/** Readings of one page's first byte that cannot all describe its server */
export interface TwoReadings {
  /** Time to first byte in the browser */
  renderTtfbMs: number;
  /** The same for the audit's plain request of the page */
  responseTimeMs: number;
  /** The plain request made once more with nothing else under way, when the first was slow too */
  responseTimeAgainMs?: number;
}

/**
 * The two readings of a page's first byte when they disagree: poor in the
 * render, good in the run's own plain request of the same page, or in the
 * second one a page gets that was slow in both (`audit/slow-pages.ts`). Each is one
 * sample that includes DNS, connection and TLS, so a network that was slow for
 * a moment, the audit's own included, reads as a slow server in one of them.
 * Null when they agree, or when either is missing.
 */
export function readingsDisagree(context: AuditContext): TwoReadings | null {
  const { cwv, responseTime } = context;
  const ttfb = cwv?.ttfb;
  if (ttfb === undefined || ttfb <= TTFB_POOR_MS || !(responseTime > 0)) return null;
  const readings = { renderTtfbMs: ttfb, responseTimeMs: responseTime };
  if (responseTime <= TTFB_GOOD_MS) return readings;
  // Read only here: a rule that asks for it waits until the crawl is over
  const again = context.responseTimeAgain;
  return again !== undefined && again <= TTFB_GOOD_MS ? { ...readings, responseTimeAgainMs: again } : null;
}

/** The second plain request, for a message; follows the first number */
export function askedAgain(responseTimeAgainMs: number): string {
  return `${responseTimeAgainMs}ms when asked again with nothing else under way`;
}

/** Why one slow reading is not judged, for a message */
export const UNCONFIRMED = 'could not be confirmed: other pages show that the network this audit ran on was slow';

/** All the numbers, for a message */
export function describeReadings({ renderTtfbMs, responseTimeMs, responseTimeAgainMs }: TwoReadings): string {
  const first = `${renderTtfbMs}ms in the render, ${responseTimeMs}ms in the audit's own request of the page`;
  return responseTimeAgainMs === undefined
    ? `two measurements of the first byte disagree: ${first}`
    : `three measurements of the first byte disagree: ${first}, ${askedAgain(responseTimeAgainMs)}`;
}

/**
 * The disagreement, when it decides a paint metric: the render's value is
 * under `goodMs` once the wait only the render had is taken out. A page that
 * would be slow without it too keeps its verdict.
 */
export function slowByFirstByteAlone(context: AuditContext, valueMs: number, goodMs: number): TwoReadings | null {
  const readings = readingsDisagree(context);
  if (!readings) return null;
  const served = readings.responseTimeAgainMs ?? readings.responseTimeMs;
  return valueMs - (readings.renderTtfbMs - served) < goodMs ? readings : null;
}
