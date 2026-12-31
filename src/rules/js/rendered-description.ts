import type { AuditContext } from '../../types.js';
import { countedUnder, defineRule, pass, fail, notMeasured } from '../define-rule.js';
import { renderedAnotherPage } from './utils/refresh-page.js';
import { missingAfterRender } from './utils/compare-dom.js';

/**
 * Rule: Rendered Meta Description Present
 *
 * Checks that a meta description tag exists in the rendered DOM after
 * JavaScript execution. Client-side rendering frameworks may fail to inject
 * the meta description, leaving search engines without a description to display.
 *
 * It reports a description the HTML had and a script lost. One the HTML never
 * had is the finding of `core-description-present`, and no script's doing.
 */
export const renderedDescriptionRule = defineRule({
  id: 'js-rendered-description',
  name: 'Rendered Meta Description Present',
  description: 'Checks that a meta description exists in the rendered DOM after JavaScript execution',
  category: 'js',
  weight: 8,
  requiresRender: true,
  run: async (context: AuditContext) => {
    const rendered$ = context.rendered$;

    if (!rendered$) {
      return notMeasured(
        'js-rendered-description',
        'Rendered DOM not available - run with --render to enable JavaScript rendering checks'
      );
    }
    const elsewhere = renderedAnotherPage('js-rendered-description', context);
    if (elsewhere) return elsewhere;

    const tag = rendered$('meta[name="description" i]');
    const description = tag.attr('content')?.trim();

    if (!description) {
      const inHtml = context.$('meta[name="description" i]');
      const written = inHtml.attr('content')?.trim();
      const details = { renderedDescription: null, ...missingAfterRender(written, '<meta name="description">', inHtml.length > 0) };
      if (!written) {
        return countedUnder(
          'js-rendered-description',
          'core-description-present',
          `The HTML has ${inHtml.length > 0 ? 'an empty' : 'no'} meta description, and no script filled it in`,
          details
        );
      }
      return fail(
        'js-rendered-description',
        `Meta description is ${tag.length > 0 ? 'empty' : 'missing'} in the rendered DOM after JavaScript execution`,
        details
      );
    }

    return pass(
      'js-rendered-description',
      'Meta description is present in the rendered DOM',
      { renderedDescription: description }
    );
  },
});
