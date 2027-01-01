import type { AuditContext } from '../../types.js';
import { defineRule, notMeasured, pass, warn } from '../define-rule.js';
import { canonicalElsewhere, noPageHere } from '../../site/groups.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { isLegalUrl, isVisitorUrl } from '../visitor-url.js';
import { getOwnPageInfo } from '../crawl/site-page-utils.js';
import { asFarAsRead } from './partial-crawl.js';
import { linkedByDesign, sendsOn } from './linked-by-design.js';
import { getInboundEdges, linkingPages, NEEDS_SITE_GRAPH_MESSAGE } from './inbound.js';
import { counted } from '../count.js';

/**
 * Rule: Inbound links only from site chrome
 *
 * A footer link on every page looks like many inbound links and carries
 * little of the signal of a link in the body. The rule warns when every
 * recorded inbound edge was in nav, header, or footer. A link to an
 * address that redirects to the page is enough to pass.
 */
export const chromeInboundRule = defineRule({
  id: 'links-chrome-inbound',
  name: 'Chrome-Only Inbound Links',
  description: 'Checks that a page has at least one inbound internal link outside nav, header, and footer',
  category: 'links',
  weight: 4,
  run: (context: AuditContext) => {
    const edges = getInboundEdges(context);
    if (!edges) {
      return notMeasured('links-chrome-inbound', NEEDS_SITE_GRAPH_MESSAGE, undefined, 'needs-crawl');
    }

    const missing = noPageHere(context.site!, context.url);
    if (missing !== undefined) return notMeasured('links-chrome-inbound', `Not judged: ${missing}`, undefined, 'not-compared');

    // The logo and the language menu are where a homepage is linked from, and
    // the pager, often a <nav>, where page 2 of a list is
    const byDesign = linkedByDesign(context) ?? (isVisitorUrl(finalUrlOf(context))
      ? 'A sign-in, account or basket page is linked from the header by design'
      : isLegalUrl(finalUrlOf(context)) ? 'A legal page is linked from the footer by design' : undefined);
    if (byDesign) return pass('links-chrome-inbound', byDesign, { inbound: edges.length });

    // As for a single inbound link: a stronger link lifts nothing the page asks to keep out of search
    if (getOwnPageInfo(context)?.noindex) {
      return notMeasured('links-chrome-inbound', 'Not judged: the page is noindex, so links to it have nothing to lift in search', undefined, 'not-applicable');
    }

    if (sendsOn(context)) {
      return pass('links-chrome-inbound', 'The page only leads on to another, which is the one to link (redirect-meta-refresh reports it)', { inbound: edges.length });
    }

    const canonical = canonicalElsewhere(context.site!, context.url);
    if (canonical !== undefined) {
      return notMeasured('links-chrome-inbound', `Not judged: the page names ${canonical} as its canonical, so that is the page to link to`, undefined, 'not-applicable');
    }

    if (edges.length === 0) {
      return pass('links-chrome-inbound', 'No inbound links to classify (orphan rules cover that case)', {
        inbound: 0,
      });
    }

    if (edges.some((edge) => edge.chrome === undefined)) {
      return notMeasured(
        'links-chrome-inbound',
        'Inbound edges do not record whether the link was in site chrome'
      );
    }

    const editorial = edges.filter((edge) => edge.chrome === false);
    if (editorial.length > 0) {
      return pass('links-chrome-inbound', `${counted(editorial.length, 'inbound link sits', 'inbound links sit')} outside site chrome`, {
        editorial: editorial.length,
        inbound: edges.length,
      });
    }

    // A link to an address that redirects here leads a visitor here too. It is
    // not among `inbound`, which counts what `seomator links` lists
    const redirected = [...linkingPages(context.site!, context.url).values()].flat().filter((edge) => edge.chrome === false);
    if (redirected.length > 0) {
      return pass(
        'links-chrome-inbound',
        `${counted(redirected.length, 'link sits', 'links sit')} outside site chrome and ${redirected.length === 1 ? 'leads' : 'lead'} here through a redirect`,
        { editorial: 0, editorialThroughRedirects: redirected.length, inbound: edges.length }
      );
    }

    return asFarAsRead(
      context,
      warn('links-chrome-inbound', 'Every inbound internal link is in the nav, header, or footer', {
        inbound: edges.length,
        linkingPages: new Set(edges.map((edge) => edge.from)).size,
        recommendation: 'Link to this page from the text of a relevant page. A list of related pages in a nav element counts as navigation here.',
      })
    );
  },
});
