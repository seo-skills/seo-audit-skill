import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';
import { renderedAnotherPage } from './utils/refresh-page.js';
import { compareAttribute } from './utils/compare-dom.js';

const singleSpaced = (text: string | null | undefined): string => (text ?? '').replace(/\s+/g, ' ').trim();

/**
 * Rule: Meta Description Changed After Rendering
 *
 * Detects when the meta description content attribute is changed by JavaScript.
 * Search engines may use the raw HTML description for snippets. If JavaScript
 * modifies it, the displayed snippet may not match what was intended.
 */
export const descriptionModifiedRule = defineRule({
  id: 'js-description-modified',
  name: 'Meta Description Changed After Rendering',
  description: 'Checks if the meta description is modified by JavaScript execution',
  category: 'js',
  weight: 7,
  requiresRender: true,
  run: async (context: AuditContext) => {
    const rendered$ = context.rendered$;

    if (!rendered$) {
      return notMeasured(
        'js-description-modified',
        'Rendered DOM not available - run with --render to enable JavaScript rendering checks'
      );
    }
    const elsewhere = renderedAnotherPage('js-description-modified', context);
    if (elsewhere) return elsewhere;

    const comparison = compareAttribute(
      context.$,
      rendered$,
      'meta[name="description" i]',
      'content'
    );

    if (!comparison) {
      return pass(
        'js-description-modified',
        'Unable to compare meta description elements'
      );
    }

    // Both missing is not a modification issue (handled by other rules)
    if (!comparison.rawValue && !comparison.renderedValue) {
      return pass(
        'js-description-modified',
        'Meta description is not present in either raw or rendered DOM (no modification detected)',
        { rawDescription: null, renderedDescription: null }
      );
    }

    // A line break or a double space more is the same text in a snippet
    if (singleSpaced(comparison.rawValue) !== singleSpaced(comparison.renderedValue)) {
      return warn(
        'js-description-modified',
        'Meta description was modified by JavaScript execution',
        {
          rawDescription: comparison.rawValue || null,
          renderedDescription: comparison.renderedValue || null,
          impact: 'Search engines may use the raw HTML description for search result snippets',
          recommendation: 'Set the correct meta description in server-side HTML rather than modifying it with JavaScript',
        }
      );
    }

    return pass(
      'js-description-modified',
      'Meta description is unchanged after JavaScript execution',
      {
        rawDescription: comparison.rawValue,
        renderedDescription: comparison.renderedValue,
      }
    );
  },
});
