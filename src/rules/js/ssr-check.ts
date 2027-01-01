import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail, notMeasured } from '../define-rule.js';
import { ENOUGH_TEXT, shellSigns, THIN_TEXT } from '../../pages/script-shell.js';
import { protectionAnswered, refreshTarget, renderedAnotherPage } from './utils/refresh-page.js';
import { bodyText as visibleBodyText } from '../content/utils/visible-text.js';

/**
 * Rule: SSR Check
 *
 * Checks if the page uses server-side rendering (SSR) or relies entirely
 * on client-side rendering (CSR). Client-side only pages may not be
 * indexed properly by search engines, especially if JavaScript rendering
 * is delayed or fails.
 *
 * An empty root element is one sign of it. A page can also be written by an
 * inline script with no such element, which the HTML alone does not show: with
 * a render the two texts are compared, and without one a page with almost no
 * text and scripts that could add some is not measured.
 */
export const ssrCheckRule = defineRule({
  id: 'js-ssr-check',
  name: 'Server-Side Rendering Check',
  description: 'Checks if the page uses SSR or relies on client-side rendering only',
  category: 'js',
  weight: 10,
  run: async (context: AuditContext) => {
    const { $ } = context;

    const blocked = protectionAnswered('js-ssr-check', context);
    if (blocked) return blocked;

    const { bodyTextLength, emptyRoot, hasFilledRoot, noscriptMessage, runsScripts } = shellSigns($);
    // A short page has a main with a line of text and links to go on; a shell has neither
    const isShortPage = emptyRoot !== null && $(emptyRoot).find('main').text().trim() !== '' && $(emptyRoot).find('a[href]').length > 0;
    const rootSelector = isShortPage ? null : emptyRoot;
    const hasEmptyRoot = rootSelector !== null;
    const hasJsRequiredNoscript = noscriptMessage !== null;

    // Count script tags for context
    const scriptCount = $('script').length;

    const details: Record<string, unknown> = {
      bodyTextLength,
      hasEmptyRoot,
      rootSelector,
      hasJsRequiredNoscript,
      scriptCount,
    };

    // Client-side only: empty root div, very little content, JS-required noscript
    if (bodyTextLength < 200 && hasEmptyRoot) {
      return fail(
        'js-ssr-check',
        $('[data-server-rendered]').length > 0 && $('h1').text().trim() !== ''
          ? "The server sends the page's frame and heading, but not its content: a script loads that in the browser"
          : 'Page appears to be client-side rendered only: empty root element with minimal HTML content',
        {
          ...details,
          ...(noscriptMessage ? { noscriptMessage } : {}),
          impact: 'Search engines may see an empty page if JavaScript execution fails or is delayed',
          recommendation: 'Implement server-side rendering (SSR) or static site generation (SSG) to include content in initial HTML',
        }
      );
    }

    // Warning: signs of CSR dependency
    if (hasEmptyRoot && bodyTextLength < 500) {
      return warn(
        'js-ssr-check',
        'Page may rely on client-side rendering: root element has minimal content',
        {
          ...details,
          ...(noscriptMessage ? { noscriptMessage } : {}),
          recommendation: 'Consider implementing SSR to ensure content is available in the initial HTML response',
        }
      );
    }

    // The note stands in every page of some frameworks; a root with text in it says that the server drew this one
    if (hasJsRequiredNoscript && !hasFilledRoot && bodyTextLength < 500) {
      return warn(
        'js-ssr-check',
        'Page indicates JavaScript is required and has minimal HTML content',
        {
          ...details,
          noscriptMessage,
          recommendation: 'Implement SSR so search engines can access content without JavaScript',
        }
      );
    }

    const target = refreshTarget(context);
    if (target && bodyTextLength < THIN_TEXT) {
      return notMeasured('js-ssr-check', `This page only sends the browser on to ${target.url}`, { ...details, refreshTarget: target.url }, 'not-applicable');
    }

    const ownRender = context.rendered$ && !renderedAnotherPage('js-ssr-check', context) ? context.rendered$ : undefined;
    if (ownRender && bodyTextLength < ENOUGH_TEXT) {
      const renderedTextLength = visibleBodyText(ownRender).length;
      if (renderedTextLength > ENOUGH_TEXT && renderedTextLength > bodyTextLength * 3) {
        return warn(
          'js-ssr-check',
          `Page relies on client-side rendering: the HTML has ${bodyTextLength} characters of text, the page after JavaScript ${renderedTextLength.toLocaleString('en-US')}`,
          {
            ...details,
            renderedTextLength,
            recommendation: 'Send the main content in the HTML (SSR or static generation) instead of writing it with JavaScript',
          }
        );
      }
    }

    if (!context.rendered$ && bodyTextLength < THIN_TEXT && runsScripts) {
      return notMeasured(
        'js-ssr-check',
        `The HTML has only ${bodyTextLength} characters of text; whether scripts add the rest takes a browser render to see`,
        details,
        'needs-render'
      );
    }

    return pass(
      'js-ssr-check',
      'Page appears to be server-side rendered with content in the initial HTML',
      details
    );
  },
});
