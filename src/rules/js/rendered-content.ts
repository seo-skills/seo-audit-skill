import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail, notMeasured } from '../define-rule.js';
import { renderedAnotherPage } from './utils/refresh-page.js';
import { textLength } from './utils/page-parts.js';

/**
 * Rule: Rendered Content Check
 *
 * Checks if significant page content is only present after JavaScript rendering.
 * Pages that rely heavily on client-side rendering may not be properly indexed
 * by search engines that do not execute JavaScript or have delayed rendering.
 * A cookie dialog and what the rendered page keeps hidden are no content.
 */
export const renderedContentRule = defineRule({
  id: 'js-rendered-content',
  name: 'Rendered Content Dependency',
  description: 'Checks if significant content is only present after JavaScript rendering',
  category: 'js',
  weight: 8,
  requiresRender: true,
  run: async (context: AuditContext) => {
    const rendered$ = context.rendered$;

    if (!rendered$) {
      return notMeasured(
        'js-rendered-content',
        'Rendered DOM not available - run with --render to enable JavaScript rendering checks'
      );
    }
    const elsewhere = renderedAnotherPage('js-rendered-content', context);
    if (elsewhere) return elsewhere;

    const rawLen = textLength(context.$, false);
    const renderedLen = textLength(rendered$, true);

    const details = {
      rawContentLength: rawLen,
      renderedContentLength: renderedLen,
      ratio: rawLen > 0 ? (renderedLen / rawLen).toFixed(2) : 'N/A',
    };

    // Page is essentially empty without JS but has content after rendering
    if (rawLen < 100 && renderedLen > 500) {
      return fail(
        'js-rendered-content',
        'Page is essentially empty without JavaScript; all content is client-side rendered',
        {
          ...details,
          impact: 'Search engines that do not execute JavaScript will see an empty page',
          recommendation: 'Implement server-side rendering (SSR) or static generation to include content in raw HTML',
        }
      );
    }

    // Most content is JS-rendered
    if (renderedLen > rawLen * 3) {
      return warn(
        'js-rendered-content',
        'Most page content is injected by JavaScript; raw HTML has significantly less content',
        {
          ...details,
          impact: 'Search engines may not index all content if JavaScript rendering is delayed or fails',
          recommendation: 'Consider server-side rendering for critical content to ensure indexability',
        }
      );
    }

    return pass(
      'js-rendered-content',
      'Page content is mostly present in raw HTML',
      details
    );
  },
});
