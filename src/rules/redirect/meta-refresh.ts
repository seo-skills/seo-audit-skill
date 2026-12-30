import type { AuditContext } from '../../types.js';
import { defineRule, pass } from '../define-rule.js';
import { refreshVerdict } from './refresh.js';

const ID = 'redirect-meta-refresh';

/**
 * Rule: Meta Refresh Redirect
 *
 * An instant redirect warns, a delayed redirect or a reload fails, and one
 * due after more than 20 hours passes (a reload) or warns (a redirect); the
 * sources for each verdict are in `refreshVerdict` (./refresh.ts).
 * `content` is read as browsers read it, and `http-equiv` is matched in any
 * letter case, as browsers do.
 */
export const metaRefreshRule = defineRule({
  id: ID,
  name: 'No Meta Refresh Redirect',
  description: 'Checks for meta refresh: an instant redirect warns (use a server-side 301), a delayed redirect or a reload fails',
  category: 'redirect',
  weight: 15,
  run: (context: AuditContext) => {
    const { $ } = context;

    const metaRefresh = $('meta[http-equiv="refresh" i]');

    if (metaRefresh.length === 0) {
      return pass(ID, 'No meta refresh redirect found');
    }

    const content = metaRefresh.first().attr('content') || '';
    return refreshVerdict(
      ID,
      content,
      { value: 'Meta refresh content', subject: 'Meta refresh', instant: 'Instant meta refresh redirect' },
      { content }
    );
  },
});
