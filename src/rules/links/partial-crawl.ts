import type { AuditContext, RuleResult } from '../../types.js';
import { addressOf, oncePerCrawl, pageOutcome } from '../../site/groups.js';
import { counted } from '../count.js';
import { MAX_UNREAD_SHARE, unreadPages } from '../crawl/unread-pages.js';

/** Pages the crawl asked for and got no answer to judge from */
const unfetchedPages = oncePerCrawl((site): string[] => [...(site.pages ?? [])].filter(([, info]) => pageOutcome(info) === 'unknown').map(([key]) => addressOf(site, key)));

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
  if (unread <= site.pageCount * MAX_UNREAD_SHARE) {
    // A page that timed out may hold the link: said, though one page of many is no reason to doubt the rest
    const failed = unfetchedPages(site);
    if (failed.length === 0) return finding;
    return {
      ...finding,
      message: `${finding.message}; ${counted(failed.length, 'page', 'pages')} could not be fetched and may link here too`,
      details: { ...finding.details, unfetchedPages: failed.slice(0, 5) },
    };
  }
  return {
    ...finding,
    message: `${finding.message}, as far as the ${site.pageCount} pages read show; ${unread} linked ${unread === 1 ? 'page was' : 'pages were'} not read and may say otherwise, so this does not count against the score`,
    details: { ...finding.details, unreadPages: unread },
    advisory: true,
  };
}

/**
 * What to add to the advice for a page without links: the page of its folder
 * (`/help/account` for `/help/account/add-a-member`), where the crawl met no
 * link to that one either. It may list this page, and is then the one to link.
 */
export function folderAdvice({ url, site }: AuditContext): string {
  if (!site?.pages || !URL.canParse(url)) return '';
  const { origin, pathname } = new URL(url);
  const folder = pathname.replace(/\/$/, '').split('/').slice(0, -1).join('/');
  if (folder === '') return '';
  const forms = [`${origin}${folder}`, `${origin}${folder}/`];
  if (forms.map((form) => site.normalize(form)).some((key) => site.pages!.has(key) || site.inboundLinksByUrl.has(key))) return '';
  return ` The crawl met no link to ${forms[0]} either: where that page exists and lists this one, link to it.`;
}
