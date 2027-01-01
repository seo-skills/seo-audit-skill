import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';
import { linkCount } from './utils/page-parts.js';
import { renderedAnotherPage } from './utils/refresh-page.js';

/**
 * Rule: Rendered Links Check
 *
 * Checks if important navigation links are only present after JavaScript
 * rendering. Search engines discover pages through links, so links that
 * only exist in the rendered DOM may be missed during initial crawling. The
 * links of a cookie dialog lead to the makers of cookies, not to pages.
 */
export const renderedLinksRule = defineRule({
  id: 'js-rendered-links',
  name: 'Rendered Links Dependency',
  description: 'Checks if important links are only present after JavaScript rendering',
  category: 'js',
  weight: 7,
  requiresRender: true,
  run: async (context: AuditContext) => {
    const rendered$ = context.rendered$;

    if (!rendered$) {
      return notMeasured(
        'js-rendered-links',
        'Rendered DOM not available - run with --render to enable JavaScript rendering checks'
      );
    }
    const elsewhere = renderedAnotherPage('js-rendered-links', context);
    if (elsewhere) return elsewhere;

    const rawLinks = linkCount(context.$);
    const renderedLinks = linkCount(rendered$);
    const linkDifference = renderedLinks - rawLinks;

    const details = {
      rawLinkCount: rawLinks,
      renderedLinkCount: renderedLinks,
      addedByJs: linkDifference > 0 ? linkDifference : 0,
    };

    if (renderedLinks > rawLinks * 2 && linkDifference > 10) {
      return warn(
        'js-rendered-links',
        `JavaScript adds ${linkDifference} links to the page; most links are not in raw HTML`,
        {
          ...details,
          impact: 'Search engines may miss JS-rendered links during initial crawling',
          recommendation: 'Include critical navigation and internal links in server-side HTML for reliable discovery',
        }
      );
    }

    return pass(
      'js-rendered-links',
      'Links are mostly present in raw HTML',
      details
    );
  },
});
