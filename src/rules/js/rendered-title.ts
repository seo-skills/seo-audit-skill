import type { AuditContext } from '../../types.js';
import { defineRule, pass, fail, notMeasured } from '../define-rule.js';
import { renderedAnotherPage } from './utils/refresh-page.js';
import { missingAfterRender } from './utils/compare-dom.js';
import { DOCUMENT_TITLE } from '../document-title.js';

/**
 * Rule: Rendered Title Present
 *
 * Checks that a <title> tag exists and has content in the rendered DOM
 * after JavaScript execution. Pages using client-side rendering frameworks
 * may fail to inject the title, leaving search engines with no title to index.
 */
export const renderedTitleRule = defineRule({
  id: 'js-rendered-title',
  name: 'Rendered Title Present',
  description: 'Checks that a <title> tag exists in the rendered DOM after JavaScript execution',
  category: 'js',
  weight: 10,
  requiresRender: true,
  run: async (context: AuditContext) => {
    const rendered$ = context.rendered$;

    if (!rendered$) {
      return notMeasured(
        'js-rendered-title',
        'Rendered DOM not available - run with --cwv to enable JavaScript rendering checks'
      );
    }
    const elsewhere = renderedAnotherPage('js-rendered-title', context);
    if (elsewhere) return elsewhere;

    const titleText = rendered$(DOCUMENT_TITLE).first().text().trim();

    if (!titleText) {
      return fail(
        'js-rendered-title',
        'Title tag is missing or empty in the rendered DOM after JavaScript execution',
        {
          renderedTitle: titleText || null,
          ...missingAfterRender(context.$(DOCUMENT_TITLE).first().text().trim(), 'the <title> tag'),
        }
      );
    }

    return pass(
      'js-rendered-title',
      'Title tag is present in the rendered DOM',
      { renderedTitle: titleText }
    );
  },
});
