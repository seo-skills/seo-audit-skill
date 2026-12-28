import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail, notMeasured } from '../define-rule.js';
import { refreshTarget, renderedAnotherPage } from './utils/refresh-page.js';
import { bodyText as visibleBodyText } from '../content/utils/visible-text.js';

/**
 * Common root element selectors used by client-side rendering frameworks.
 */
const CSR_ROOT_SELECTORS = ['#root', '#app', '#__next', '#__nuxt', '#__svelte'];

/**
 * Patterns in <noscript> content that indicate JS-only rendering.
 */
const NOSCRIPT_JS_PATTERNS = [
  /enable\s+javascript/i,
  /javascript\s+is\s+required/i,
  /you\s+need\s+to\s+enable\s+javascript/i,
  /this\s+app\s+requires\s+javascript/i,
  /please\s+enable\s+javascript/i,
  /javascript\s+must\s+be\s+enabled/i,
  /requires\s+javascript/i,
];

/** Below this many characters of text the HTML shows little of a page */
const THIN_TEXT = 200;
/** Above this many the page has content of its own */
const ENOUGH_TEXT = 500;

/** Script types the browser runs; JSON-LD and templates add nothing to the page */
const RUNNABLE_TYPE = /^(?:|module|(?:text|application)\/(?:x-)?(?:java|ecma)script)$/i;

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

    const bodyText = visibleBodyText($);
    const bodyTextLength = bodyText.length;

    // Check for CSR root elements
    let hasEmptyRoot = false;
    let rootSelector: string | null = null;

    for (const selector of CSR_ROOT_SELECTORS) {
      const el = $(selector);
      if (el.length > 0) {
        const rootText = el.text().trim();
        const rootChildren = el.children().length;
        // Consider "empty" if the root has very little text and few children
        if (rootText.length < 50 && rootChildren <= 2) {
          hasEmptyRoot = true;
          rootSelector = selector;
          break;
        }
      }
    }

    // Check for noscript messages indicating JS requirement
    let hasJsRequiredNoscript = false;
    let noscriptMessage: string | null = null;

    $('noscript').each((_, el) => {
      const text = $(el).text().trim();
      for (const pattern of NOSCRIPT_JS_PATTERNS) {
        if (pattern.test(text)) {
          hasJsRequiredNoscript = true;
          noscriptMessage = text.slice(0, 200);
          return false; // break .each()
        }
      }
    });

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
        'Page appears to be client-side rendered only: empty root element with minimal HTML content',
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

    if (hasJsRequiredNoscript && bodyTextLength < 500) {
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

    const runnable = $('script').toArray().some((el) => RUNNABLE_TYPE.test((el.attribs['type'] ?? '').split(';')[0].trim()));
    if (!context.rendered$ && bodyTextLength < THIN_TEXT && runnable) {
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
