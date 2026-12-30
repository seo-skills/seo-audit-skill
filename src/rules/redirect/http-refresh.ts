import type { AuditContext } from '../../types.js';
import { defineRule, pass } from '../define-rule.js';
import { refreshVerdict } from './refresh.js';

const ID = 'redirect-http-refresh';

/**
 * Rule: HTTP Refresh Header
 *
 * A `Refresh` response header does what `<meta http-equiv="refresh">`
 * does: WHATWG HTML runs the same declarative refresh steps on its value,
 * and Google Search reads it as the same redirect. So it gets the same
 * verdicts as redirect-meta-refresh (see `refreshVerdict`, ./refresh.ts):
 * an instant redirect warns, a delayed redirect or a reload fails, and one
 * due after more than 20 hours passes (a reload) or warns (a redirect).
 */
export const httpRefreshRule = defineRule({
  id: ID,
  name: 'No HTTP Refresh Header',
  description: 'Checks the Refresh response header: an instant redirect warns (use a server-side 301), a delayed redirect or a reload fails',
  category: 'redirect',
  weight: 10,
  run: (context: AuditContext) => {
    const refreshHeader = context.headers['refresh'];

    if (!refreshHeader) {
      return pass(ID, 'No Refresh HTTP header present');
    }

    return refreshVerdict(
      ID,
      refreshHeader,
      { value: 'Refresh header', subject: 'The Refresh header', instant: 'Instant Refresh header redirect' },
      { refreshHeader }
    );
  },
});
