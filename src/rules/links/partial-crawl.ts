import type { AuditContext, RuleResult } from '../../types.js';
import { MAX_UNREAD_SHARE, unreadPages } from '../crawl/unread-pages.js';

/**
 * A finding of the kind "no other page links here in a better way", as far as
 * the crawl can know it.
 *
 * A crawl that stopped before it read the pages it found cannot say it: the
 * better link may be on one of them (on five of six sites, a crawl of 80 pages
 * took back what one of 10 had said). The finding is still listed, says how
 * much was not read, and does not count against the score, as
 * `crawl-sitemap-orphan-urls` does it.
 */
export function asFarAsRead(context: AuditContext, finding: RuleResult): RuleResult {
  const { site } = context;
  if (!site) return finding;
  const unread = unreadPages(context, site);
  if (unread <= site.pageCount * MAX_UNREAD_SHARE) return finding;
  return {
    ...finding,
    message: `${finding.message}, as far as the ${site.pageCount} pages read show; ${unread} linked ${unread === 1 ? 'page was' : 'pages were'} not read and may say otherwise, so this does not count against the score`,
    details: { ...finding.details, unreadPages: unread },
    advisory: true,
  };
}
