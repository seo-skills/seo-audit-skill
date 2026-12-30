import type { AuditContext, RuleResult } from '../../types.js';
import { notMeasured } from '../define-rule.js';
import { isBotProtection } from '../../pages/bot-protection.js';

/** The whole of a file that proves to a search engine who owns the site: `google-site-verification: google1a2b.html` */
const VERIFICATION_FILE = /^\s*google-site-verification:\s*[\w.-]+\s*$/;

/** The result of a rule that asks a page for links, where what was read is no page of the site; undefined for a page */
export function notAPage(ruleId: string, context: AuditContext): RuleResult | undefined {
  if (VERIFICATION_FILE.test(context.html)) {
    return notMeasured(ruleId, 'A file that proves who owns the site, not a page: it needs no links', undefined, 'not-applicable');
  }
  if (isBotProtection(context)) return notMeasured(ruleId, 'Bot protection answered in place of the page, so its links are not known', undefined, 'could-not-verify');
  return undefined;
}
