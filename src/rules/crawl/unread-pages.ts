import type { AuditContext, SiteContext } from '../../types.js';
import { judgeAgainstRobots, onOrigin, robotsSnapshotOf, type RobotsSnapshot } from '../../crawler/robots.js';
import { getUserAgent } from '../../crawler/user-agent.js';

/** Above this share of known URLs left unread, what looks like an orphan is reported without counting against the score */
export const MAX_UNREAD_SHARE = 0.1;

/** Paths of files, which hold no links to other pages */
const FILE_PATH = /\.(?:pdf|docx?|xlsx?|pptx?|zip|rar|gz|dmg|exe|jpe?g|png|gif|svg|webp|avif|ico|mp[34]|webm|css|js|json|xml|txt|csv|ics)(?:\?|$)/i;

/** Per host's view of the crawl: what was left unread under the robots.txt it was asked about */
const unreadCounts = new WeakMap<SiteContext, { robots: RobotsSnapshot | undefined; unread: number }>();

/** Internal URLs that a crawled page links to and that the crawl did not fetch */
export function unreadPages(context: AuditContext, site: SiteContext): number {
  const robots = robotsSnapshotOf(context);
  let known = unreadCounts.get(site);
  if (!known || known.robots !== robots) unreadCounts.set(site, (known = { robots, unread: countUnread(context, site, robots) }));
  return known.unread;
}

function countUnread(context: AuditContext, site: SiteContext, robots: RobotsSnapshot | undefined): number {
  if (!site.pages) return 0;
  // With several hosts in the crawl, this robots.txt speaks for one of them
  const governs = (url: string) => !context.isInternalHost || robots === undefined || onOrigin(url, robots.origin);
  const blocked = (url: string) => robots !== undefined && governs(url) && !judgeAgainstRobots(robots, url, getUserAgent()).allowed;
  let unread = 0;
  for (const [key, linkers] of site.inboundLinksByUrl) {
    // Found on a sitemap page alone: no link of the crawl proper was left unread
    if (site.unreached && [...linkers].every((from) => site.unreached!.has(from))) continue;
    if (site.pages.has(key) || site.redirectTargetByUrl?.has(key)) continue;
    // A file holds no links to follow, and a page robots.txt keeps the crawl
    // from is never read, however large the crawl
    if (FILE_PATH.test(key) || blocked(key)) continue;
    unread++;
  }
  return unread;
}
