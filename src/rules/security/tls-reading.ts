import type { AuditContext, RuleResult } from '../../types.js';
import { isTlsUnreadable, type TlsCertificate } from '../../net/tls.js';
import { notMeasured } from '../define-rule.js';

/**
 * The certificate reading a rule judges, or the not-measured result that says
 * why there is none. Never a guess: a host whose certificate could not be read
 * may have a perfectly good one.
 */
export function certificateFor(ruleId: string, context: AuditContext): TlsCertificate | RuleResult {
  const reading = context.tls;
  if (!reading) {
    return notMeasured(ruleId, 'The certificate was not read in this run', { isHttps: true }, 'could-not-verify');
  }
  if (isTlsUnreadable(reading)) {
    return notMeasured(
      ruleId,
      `The certificate of ${reading.host} could not be read (${reading.failure}): ${reading.message}`,
      { isHttps: true, host: reading.host, failure: reading.failure },
      'could-not-verify'
    );
  }
  return reading;
}
