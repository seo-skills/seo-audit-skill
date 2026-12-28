import type { AuditContext } from '../../types.js';
import { visibleText } from '../a11y/visible-text.js';
import { defineRule, pass, fail, notMeasured } from '../define-rule.js';
import { renderedAnotherPage } from './utils/refresh-page.js';
import { missingAfterRender } from './utils/compare-dom.js';

/**
 * Rule: Rendered H1 Present
 *
 * Checks that an H1 heading exists in the rendered DOM after JavaScript
 * execution. Pages that rely entirely on client-side rendering may not
 * have any H1 visible to search engine crawlers.
 */
export const renderedH1Rule = defineRule({
  id: 'js-rendered-h1',
  name: 'Rendered H1 Present',
  description: 'Checks that an H1 heading exists in the rendered DOM after JavaScript execution',
  category: 'js',
  weight: 8,
  requiresRender: true,
  run: async (context: AuditContext) => {
    const rendered$ = context.rendered$;

    if (!rendered$) {
      return notMeasured(
        'js-rendered-h1',
        'Rendered DOM not available - run with --cwv to enable JavaScript rendering checks'
      );
    }
    const elsewhere = renderedAnotherPage('js-rendered-h1', context);
    if (elsewhere) return elsewhere;

    const h1Text = visibleText(rendered$('h1').first().text());

    if (!h1Text) {
      return fail(
        'js-rendered-h1',
        'H1 heading is missing or empty in the rendered DOM after JavaScript execution',
        {
          renderedH1: null,
          ...missingAfterRender(visibleText(context.$('h1').first().text()), 'an H1 heading'),
        }
      );
    }

    return pass(
      'js-rendered-h1',
      'H1 heading is present in the rendered DOM',
      { renderedH1: h1Text }
    );
  },
});
