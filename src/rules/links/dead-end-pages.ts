import type { AuditContext } from '../../types.js';
import { defineRule, notMeasured, pass, warn } from '../define-rule.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { isUnrenderedScriptShell } from '../../pages/script-shell.js';
import { notAPage } from './not-a-page.js';
import { counted } from '../count.js';
import { hasLinksInTemplates } from '../../crawler/page-anchors.js';

/**
 * Rule: Check for dead-end pages (no outgoing internal links)
 *
 * Dead-end pages have no internal links for users to navigate to other
 * pages on the site, which hurts both user experience and crawlability.
 */
export const deadEndPagesRule = defineRule({
  id: 'links-dead-end-pages',
  name: 'No Dead-End Pages',
  description: 'Checks that pages have at least one outgoing internal link for navigation',
  category: 'links',
  weight: 1,
  run: (context: AuditContext) => {
    const { links } = context;
    // Same-page links name the URL that served the page
    const pageUrl = new URL(finalUrlOf(context));

    // Filter to internal links, excluding self-anchors (same page with hash)
    const outgoingInternalLinks = links.filter((link) => {
      if (!link.isInternal) return false;

      try {
        const linkUrl = new URL(link.href);
        // Exclude links to the same page (only different by hash)
        if (
          linkUrl.host === pageUrl.host &&
          linkUrl.pathname === pageUrl.pathname &&
          linkUrl.search === pageUrl.search
        ) {
          return false;
        }
        return true;
      } catch {
        return false;
      }
    });

    if (outgoingInternalLinks.length === 0) {
      const noPage = notAPage('links-dead-end-pages', context);
      if (noPage) return noPage;
      if (isUnrenderedScriptShell(context)) {
        return notMeasured(
          'links-dead-end-pages',
          'The HTML holds no internal links and little text; whether scripts add them takes a browser render to see',
          { internalLinkCount: 0 },
          'needs-render'
        );
      }
      if (!context.rendered$ && hasLinksInTemplates(context.$)) {
        return notMeasured(
          'links-dead-end-pages',
          'The internal links of this page stand in a <template>; whether a script puts them on the page takes a browser render to see',
          { internalLinkCount: 0 },
          'needs-render'
        );
      }
      return warn(
        'links-dead-end-pages',
        'Page is a dead-end with no outgoing internal links',
        {
          internalLinkCount: 0,
          recommendation: 'Add navigation links, related content links, or breadcrumbs',
        }
      );
    }

    return pass(
      'links-dead-end-pages',
      `Page has ${counted(outgoingInternalLinks.length, 'outgoing internal link')}`,
      { internalLinkCount: outgoingInternalLinks.length }
    );
  },
});
