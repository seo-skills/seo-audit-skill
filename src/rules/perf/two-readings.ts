import type { AuditContext } from '../../types.js';
import { TTFB_GOOD_MS, TTFB_POOR_MS } from './ttfb-thresholds.js';

/** Two readings of one page's first byte that cannot both describe its server */
export interface TwoReadings {
  /** Time to first byte in the browser */
  renderTtfbMs: number;
  /** The same for the audit's plain request of the page */
  responseTimeMs: number;
}

/**
 * The two readings of a page's first byte when they disagree: poor in the
 * render, good in the run's own plain request of the same page. Each is one
 * sample that includes DNS, connection and TLS, so a network that was slow for
 * a moment, the audit's own included, reads as a slow server in one of them.
 * Null when they agree, or when either is missing.
 */
export function readingsDisagree({ cwv, responseTime }: AuditContext): TwoReadings | null {
  const ttfb = cwv?.ttfb;
  if (ttfb === undefined || ttfb <= TTFB_POOR_MS) return null;
  if (!(responseTime > 0) || responseTime > TTFB_GOOD_MS) return null;
  return { renderTtfbMs: ttfb, responseTimeMs: responseTime };
}

/** Both numbers, for a message */
export function describeReadings({ renderTtfbMs, responseTimeMs }: TwoReadings): string {
  return `two measurements of the first byte disagree: ${renderTtfbMs}ms in the render, ${responseTimeMs}ms in the audit's own request of the page`;
}

/**
 * The disagreement, when it decides a paint metric: the render's value is
 * under `goodMs` once the wait only the render had is taken out. A page that
 * would be slow without it too keeps its verdict.
 */
export function slowByFirstByteAlone(context: AuditContext, valueMs: number, goodMs: number): TwoReadings | null {
  const readings = readingsDisagree(context);
  if (!readings) return null;
  return valueMs - (readings.renderTtfbMs - readings.responseTimeMs) < goodMs ? readings : null;
}
