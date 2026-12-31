import { isNoindex } from '../../pages/indexability.js';
import type { AuditContext } from '../../types.js';
import { countedUnder, defineRule, pass, fail, notMeasured } from '../define-rule.js';
import { renderedAnotherPage } from './utils/refresh-page.js';
import { missingAfterRender } from './utils/compare-dom.js';

/**
 * Rule: Rendered Canonical Present
 *
 * Checks that a canonical link tag exists in the rendered DOM after JavaScript
 * execution. If the canonical is only injected by JavaScript and rendering fails,
 * search engines may not discover the preferred URL for the page.
 *
 * As `core-canonical-present` has it, a noindex page needs none, and one the
 * HTML never had is that rule's finding; this one reports a tag a script lost.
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
        'Rendered DOM not available - run with --render to enable JavaScript rendering checks'
      );
    }
    const elsewhere = renderedAnotherPage('js-rendered-canonical', context);
    if (elsewhere) return elsewhere;

    const canonicalHref = rendered$('link[rel="canonical"]').attr('href')?.trim();

    if (!canonicalHref) {
      const written = context.$('link[rel="canonical"]').attr('href')?.trim();
      const details = { renderedCanonical: null, ...missingAfterRender(written, '<link rel="canonical">') };
      if (isNoindex(context)) {
        return notMeasured('js-rendered-canonical', 'The page is noindex, so it needs no canonical', details, 'not-applicable');
      }
      if (!written) {
        return countedUnder('js-rendered-canonical', 'core-canonical-present', 'The HTML has no canonical URL, and no script added one', details);
      }
      return fail('js-rendered-canonical', 'Canonical link tag is missing in the rendered DOM after JavaScript execution', details);
    }

    return pass(
      'js-rendered-canonical',
      'Canonical link tag is present in the rendered DOM',
      { renderedCanonical: canonicalHref }
    );
  },
});
