import type { AuditContext } from '../../types.js';
import { countedUnder, defineRule, pass, fail, notMeasured } from '../define-rule.js';
import { renderedAnotherPage } from './utils/refresh-page.js';
import { missingAfterRender } from './utils/compare-dom.js';
import { DOCUMENT_TITLE } from '../document-title.js';
import { visibleText } from '../a11y/visible-text.js';

/**
 * Rule: Rendered Title Present
 *
 * Checks that a <title> tag exists and has content in the rendered DOM
 * after JavaScript execution. Pages using client-side rendering frameworks
 * may fail to inject the title, leaving search engines with no title to index.
 *
 * It reports a title the HTML had and a script lost. One the HTML never had is
 * the finding of `core-title-present`.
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
        'Rendered DOM not available - run with --render to enable JavaScript rendering checks'
      );
    }
    const elsewhere = renderedAnotherPage('js-rendered-title', context);
    if (elsewhere) return elsewhere;

    const titleText = visibleText(rendered$(DOCUMENT_TITLE).first().text());

    if (!titleText) {
      const written = visibleText(context.$(DOCUMENT_TITLE).first().text());
      const details = { renderedTitle: null, ...missingAfterRender(written, 'the <title> tag') };
      if (!written) {
        return countedUnder('js-rendered-title', 'core-title-present', 'The HTML has no title, and no script added one', details);
      }
      return fail('js-rendered-title', 'Title tag is missing or empty in the rendered DOM after JavaScript execution', details);
    }

    return pass(
      'js-rendered-title',
      'Title tag is present in the rendered DOM',
      { renderedTitle: titleText }
    );
  },
});
