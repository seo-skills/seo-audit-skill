import type { AuditContext } from '../../types.js';
import { defineRule, pass, fail, notMeasured } from '../define-rule.js';
import { renderedAnotherPage } from './utils/refresh-page.js';
import { missingAfterRender } from './utils/compare-dom.js';

/**
 * Rule: Rendered Canonical Present
 *
 * Checks that a canonical link tag exists in the rendered DOM after JavaScript
 * execution. If the canonical is only injected by JavaScript and rendering fails,
 * search engines may not discover the preferred URL for the page.
 */
export const renderedCanonicalRule = defineRule({
  id: 'js-rendered-canonical',
  name: 'Rendered Canonical Present',
  description: 'Checks that a canonical link tag exists in the rendered DOM after JavaScript execution',
  category: 'js',
  weight: 8,
  requiresRender: true,
  run: async (context: AuditContext) => {
    const rendered$ = context.rendered$;

    if (!rendered$) {
      return notMeasured(
        'js-rendered-canonical',
        'Rendered DOM not available - run with --cwv to enable JavaScript rendering checks'
      );
    }
    const elsewhere = renderedAnotherPage('js-rendered-canonical', context);
    if (elsewhere) return elsewhere;

    const canonicalHref = rendered$('link[rel="canonical"]').attr('href')?.trim();

    if (!canonicalHref) {
      return fail(
        'js-rendered-canonical',
        'Canonical link tag is missing in the rendered DOM after JavaScript execution',
        {
          renderedCanonical: null,
          ...missingAfterRender(context.$('link[rel="canonical"]').attr('href')?.trim(), '<link rel="canonical">'),
        }
      );
    }

    return pass(
      'js-rendered-canonical',
      'Canonical link tag is present in the rendered DOM',
      { renderedCanonical: canonicalHref }
    );
  },
});
