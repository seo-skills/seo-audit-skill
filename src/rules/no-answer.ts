import type { RuleResult, UrlFailure } from '../types.js';
import { notMeasured } from './define-rule.js';

/**
 * The result of a check whose own request got no answer: it timed out, the
 * run's time limit came first, or the host asked this client to slow down.
 * That says nothing about the site, so it is never a finding.
 */
export function noAnswer(ruleId: string, url: string, why: unknown, details?: Record<string, unknown>): RuleResult {
  const reason = why instanceof Error ? why.message : String(why);
  // `getText` and the robots.txt reading name the URL in their own message
  const message = reason.startsWith(url) ? `Not checked: ${reason}` : `Not checked: ${url} did not answer (${reason})`;
  return notMeasured(ruleId, message, { ...details, url }, 'could-not-verify');
}

/** Failures that are ours or passing, as opposed to a host that is not there */
export function isPassingFailure(failure: UrlFailure | undefined): boolean {
  return failure === 'timeout' || failure === 'time-limit' || failure === 'too-large' || failure === 'replay-miss';
}
