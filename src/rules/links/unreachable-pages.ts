import type { AuditContext } from '../../types.js';
import { addressOf, canonicalElsewhere, noPageHere } from '../../site/groups.js';
import { redirectsTo } from '../../site/redirect-aliases.js';
import { counted } from '../count.js';
import { getOwnPageInfo } from '../crawl/site-page-utils.js';
import { MAX_UNREAD_SHARE, unreadPages } from '../crawl/unread-pages.js';
import { defineRule, notMeasured, pass, warn } from '../define-rule.js';
import { depthFromHostRoot } from './depth.js';
import { linkingPages, NEEDS_SITE_GRAPH_MESSAGE } from './inbound.js';

const ID = 'links-unreachable-pages';

/**
 * Rule: Pages no click path reaches
 *
 * A group of pages that link only to one another has inbound links on every
 * page, so `links-orphan-pages` passes them, and still nobody who starts at the
 * home page can click there. Usually it is a language version that only
 * hreflang or the sitemap names. On a host besides the start page's, its own
 * home page is a way in too; the home page of one of its languages is not. A page with no inbound link at all is the
 * orphan rule's, and one linked only with nofollow is
 * `links-inbound-all-nofollow`'s: neither is repeated here.
 *
 * Advisory: a language menu drawn by a script is a way in that the served
 * HTML does not show, and one missing link can put a whole language here.
 */
export const unreachablePagesRule = defineRule({
  id: ID,
  name: 'Pages No Click Path Reaches',
  description: 'Checks that a page with inbound links can be reached by clicking from the start page or its own host\'s home page',
  category: 'links',
  weight: 3,
  advisory: true,
  run: (context: AuditContext) => {
    const { site } = context;
    if (!site?.inboundEdgesByUrl) return notMeasured(ID, NEEDS_SITE_GRAPH_MESSAGE, undefined, 'needs-crawl');

    const missing = noPageHere(site, context.url);
    if (missing !== undefined) return notMeasured(ID, `Not judged: ${missing}`, undefined, 'not-compared');

    const reached = (url: string) => site.depthByUrl.has(url) || depthFromHostRoot(site).has(url);
    const url = site.normalize(context.url);
    if (reached(url)) return pass(ID, 'Links lead to this page from the start page or its host\'s home page');

    const page = redirectsTo(site, url);
    if (page !== undefined) return notMeasured(ID, `Not judged: redirects to ${addressOf(site, page)}, where links to this URL count`, undefined, 'not-compared');
    if (getOwnPageInfo(context)?.noindex) {
      return notMeasured(ID, 'Not judged: the page is noindex, so search does not need a way to it', undefined, 'not-applicable');
    }
    const canonical = canonicalElsewhere(site, url);
    if (canonical !== undefined) {
      return notMeasured(ID, `Not judged: the page names ${canonical} as its canonical, so that is the page to link to`, undefined, 'not-applicable');
    }

    const linking = [...linkingPages(site, url).keys()];
    if (linking.length === 0) return pass(ID, 'No page links here at all, which links-orphan-pages reports');
    if (linking.some(reached)) return pass(ID, 'Pages that can be reached link here, but only with nofollow links; links-inbound-all-nofollow reports those');

    const unread = unreadPages(context, site);
    if (unread > site.pageCount * MAX_UNREAD_SHARE) {
      return notMeasured(
        ID,
        `${counted(unread, 'linked page was', 'linked pages were')} not read, and the way to this page may lead through one of them`,
        { unreadPages: unread },
        'could-not-verify'
      );
    }

    const sources = [...(site.discoverySourceByUrl?.get(url) ?? [])].filter((source) => source !== 'link');
    return warn(
      ID,
      'No click path leads here from the start page: only pages that cannot be reached either link to this one',
      {
        linkedFrom: linking.slice(0, 5).map((from) => addressOf(site, from)),
        linkingPages: linking.length,
        ...(sources.length > 0 && { foundThrough: sources }),
        ...(!context.rendered$ && { note: 'Links that a script adds, such as a language menu, are seen only with --render' }),
        recommendation: 'Link to the first page of this group from a page visitors can reach, for example with a language menu made of ordinary links.',
      }
    );
  },
});
