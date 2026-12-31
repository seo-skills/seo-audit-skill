import type { AuditContext } from '../../types.js';
import { visibleText } from '../a11y/visible-text.js';
import { countedUnder, defineRule, pass, fail, notMeasured } from '../define-rule.js';
import { renderedAnotherPage } from './utils/refresh-page.js';
import { missingAfterRender } from './utils/compare-dom.js';

/**
 * Rule: Rendered H1 Present
 *
 * Checks that an H1 heading exists in the rendered DOM after JavaScript
 * execution. Pages that rely entirely on client-side rendering may not
 * have any H1 visible to search engine crawlers.
 *
 * It reports an H1 the HTML had and a script lost. One the HTML never had is
 * the finding of `core-h1-present`.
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
        'Rendered DOM not available - run with --render to enable JavaScript rendering checks'
      );
    }
    const elsewhere = renderedAnotherPage('js-rendered-h1', context);
    if (elsewhere) return elsewhere;

    const h1Text = visibleText(rendered$('h1').first().text());

    if (!h1Text) {
      const written = visibleText(context.$('h1').first().text());
      const details = { renderedH1: null, ...missingAfterRender(written, 'an H1 heading') };
      if (!written) {
        return countedUnder('js-rendered-h1', 'core-h1-present', 'The HTML has no H1 with text, and no script added one', details);
      }
      return fail('js-rendered-h1', 'H1 heading is missing or empty in the rendered DOM after JavaScript execution', details);
    }

    return pass(
      'js-rendered-h1',
      'H1 heading is present in the rendered DOM',
      { renderedH1: h1Text }
    );
  },
});
