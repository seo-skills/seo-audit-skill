import type { AuditContext } from '../../types.js';
import { defineRule, notMeasured, pass, warn } from '../define-rule.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { isUnrenderedScriptShell } from '../../pages/script-shell.js';
import { notAPage } from './not-a-page.js';
import { counted } from '../count.js';
import { hasLinksInTemplates } from '../../crawler/page-anchors.js';

/**
 * Rule: Check that page has internal links (warn if no internal links)
 */
export const internalPresentRule = defineRule({
  id: 'links-internal-present',
  name: 'Internal Links Present',
  description: 'Checks that the page contains internal links for navigation and crawlability',
  category: 'links',
  weight: 1,
  run: async (context: AuditContext) => {
    const { links } = context;
    // A link to the page itself names the URL that served it
    const url = finalUrlOf(context);
    const internalLinks = links.filter((link) => link.isInternal);

    // Filter out self-referencing links (same page anchors)
    const uniqueInternalLinks = internalLinks.filter((link) => {
      try {
        const linkUrl = new URL(link.href);
        const currentUrl = new URL(url);
        // Remove hash and compare
        linkUrl.hash = '';
        currentUrl.hash = '';
        return linkUrl.href !== currentUrl.href;
      } catch {
        return true;
      }
    });

    if (uniqueInternalLinks.length === 0) {
      const noPage = notAPage('links-internal-present', context);
      if (noPage) return noPage;
      if (isUnrenderedScriptShell(context)) {
        return notMeasured(
          'links-internal-present',
          'The HTML holds no internal links and little text; whether scripts add them takes a browser render to see',
          { internalLinkCount: 0 },
          'needs-render'
        );
      }
      if (!context.rendered$ && hasLinksInTemplates(context.$)) {
        return notMeasured(
          'links-internal-present',
          'The internal links of this page stand in a <template>; whether a script puts them on the page takes a browser render to see',
          { internalLinkCount: 0 },
          'needs-render'
        );
      }
      return warn(
        'links-internal-present',
        'No internal links found on this page',
        {
          internalLinkCount: 0,
          selfLinks: internalLinks.length,
          suggestion: 'Add internal links to improve site navigation and help search engines crawl your site',
        }
      );
    }

    return pass(
      'links-internal-present',
      `Found ${counted(uniqueInternalLinks.length, 'internal link')} on this page`,
      {
        internalLinkCount: uniqueInternalLinks.length,
        examples: uniqueInternalLinks.slice(0, 5).map((link) => link.href),
      }
    );
  },
});
