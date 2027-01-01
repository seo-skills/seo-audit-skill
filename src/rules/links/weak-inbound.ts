import type { AuditContext } from '../../types.js';
import { defineRule, notMeasured, pass, warn } from '../define-rule.js';
import { pageNumberInUrl } from '../../pages/indexability.js';
import { addressOf, canonicalElsewhere, noPageHere } from '../../site/groups.js';
import { redirectsTo } from '../../site/redirect-aliases.js';
import { getOwnPageInfo } from '../crawl/site-page-utils.js';
import { searchSigns } from '../url/internal-search.js';
import { onErrorScreen } from '../error-screen.js';
import { asFarAsRead, folderAdvice } from './partial-crawl.js';
import { getInboundEdges, linkingPages, NEEDS_SITE_GRAPH_MESSAGE } from './inbound.js';

/**
 * Rule: Exactly one dofollow inbound link
 *
 * One followed internal link is enough to be found and not enough to look
 * important. The crawl entry URL is skipped: it is often linked only from
 * the pages it links to. Zero inbound links are left to the orphan rules.
 *
 * Linking pages are counted, not links: two links from the same page are
 * still one page vouching for this one. This rule owns the one-linking-page
 * warning; `links-orphan-pages` no longer repeats it. A URL that redirects is
 * not a page on either side: see `linkingPages`.
 */
export const weakInboundRule = defineRule({
  id: 'links-weak-inbound',
  name: 'Single Inbound Link',
  description: 'Checks that a non-entry page has more than one dofollow inbound internal link',
  category: 'links',
  weight: 3,
  run: (context: AuditContext) => {
    const edges = getInboundEdges(context);
    if (!edges || !context.site) {
      return notMeasured('links-weak-inbound', NEEDS_SITE_GRAPH_MESSAGE, undefined, 'needs-crawl');
    }

    const missing = noPageHere(context.site, context.url);
    if (missing !== undefined) return notMeasured('links-weak-inbound', `Not judged: ${missing}`, undefined, 'not-compared');

    // Nobody is to be led to an error, whatever status it is sent with
    const error = onErrorScreen('links-weak-inbound', context);
    if (error) return error;

    if (context.site.normalize(context.url) === context.site.normalize(context.site.entryUrl)) {
      return pass('links-weak-inbound', 'The crawl entry URL is not judged for a single inbound link', {
        inbound: edges.length,
      });
    }

    // The series links its pages one to the next, and what it lists is what is to be found
    // (an article of a guide names its neighbours too, and has no page number)
    // `?p=12` is a post in WordPress as often as a page number
    const number = pageNumberInUrl(context.url);
    if (getOwnPageInfo(context)?.isPaginated && number !== undefined && number.method !== 'p' && number.pageNumber > 1) {
      return notMeasured('links-weak-inbound', 'Not judged: a later page of a series, which the pages beside it link to', undefined, 'not-applicable');
    }

    const page = redirectsTo(context.site, context.url);
    if (page !== undefined) {
      return notMeasured('links-weak-inbound', `Not judged: redirects to ${addressOf(context.site, page)}, where links to this URL count`, undefined, 'not-compared');
    }

    // More links help a page to be found in search, which this one asks not to be
    if (getOwnPageInfo(context)?.noindex) {
      return notMeasured('links-weak-inbound', 'Not judged: the page is noindex, so links to it have nothing to lift in search', undefined, 'not-applicable');
    }

    // Nor is this the address to be found: what links to it lift is the page it names
    const canonical = canonicalElsewhere(context.site, context.url);
    if (canonical !== undefined) {
      return notMeasured('links-weak-inbound', `Not judged: the page names ${canonical} as its canonical, so that is the page to link to`, undefined, 'not-applicable');
    }

    // A search result is to be kept out of the index, not given more links
    if (searchSigns(new URL(context.url))) {
      return notMeasured('links-weak-inbound', 'Not judged: the URL looks like an internal search result, which url-internal-search reports', undefined, 'not-applicable');
    }

    // Links that lead here, whichever address they name; a nofollow link passes nothing
    const linking = [...linkingPages(context.site, context.url)]
      .map(([from, links]) => ({ from, links: links.filter((edge) => !edge.nofollow) }))
      .filter(({ links }) => links.length > 0);
    const followed = linking.flatMap(({ links }) => links);
    // Beside the links that name this address itself, which are the page's links in
    const throughRedirects = followed.length - edges.filter((edge) => !edge.nofollow).length;
    const through = throughRedirects > 0 && { throughRedirects };
    if (linking.length !== 1) {
      return pass(
        'links-weak-inbound',
        linking.length === 0
          ? 'No dofollow inbound links (orphan rules cover that case)'
          : `${linking.length} pages link here with followed links`,
        { followed: followed.length, linkingPages: linking.length, ...through }
      );
    }

    const redirected = throughRedirects === followed.length ? ', through a URL that redirects here' : '';
    const finding = warn('links-weak-inbound', `Only one page of the crawl links here with a followed internal link${redirected}`, {
      from: addressOf(context.site, linking[0].from),
      anchor: followed[0].anchor,
      followed: followed.length,
      ...through,
      recommendation: `Add a followed internal link from another relevant page.${folderAdvice(context)}`,
    });
    return asFarAsRead(context, finding);
  },
});
