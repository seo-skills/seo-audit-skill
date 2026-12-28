import type { AuditContext, ConsoleMessageInfo } from '../../types.js';
import { defineRule, pass, warn, fail, renderRecordMissing } from '../define-rule.js';
import { counted } from '../count.js';

/**
 * Console noise that says nothing about the page's own health.
 *
 * Browser extensions, ad blockers and privacy tooling inject scripts that log
 * into the page's console, and third-party tags routinely warn about
 * deprecations the site cannot act on. Reporting those as page defects trains
 * people to ignore the rule.
 */
const IGNORABLE_PATTERNS: RegExp[] = [
  /^Failed to load resource/i, // covered in detail by js-failed-requests
  /chrome-extension:\/\//i,
  /moz-extension:\/\//i,
  /\[Intervention\]/i,
  /was preloaded using link preload but not used/i,
  /Tracking Prevention blocked/i,
  /Third-party cookie will be blocked/i,
];

/**
 * Cloudflare's challenge script writes styled test lines (`%c%d
 * font-size:0;color:transparent NaN`) to the console with `console.error`,
 * on every page that carries a widget. What it says in words, such as a wrong
 * site key, does not start that way and is reported.
 */
function isChallengeProbe({ text, sourceUrl }: ConsoleMessageInfo): boolean {
  return text.startsWith('%c') && /^https:\/\/challenges\.cloudflare\.com\//i.test(sourceUrl ?? '');
}

function isIgnorable(message: ConsoleMessageInfo): boolean {
  return IGNORABLE_PATTERNS.some((pattern) => pattern.test(message.text)) || isChallengeProbe(message);
}

/** Trim a message for reporting without losing the identifying part */
function summarise(text: string): string {
  const oneLine = text.replace(/\s+/g, ' ').trim();
  return oneLine.length > 160 ? `${oneLine.slice(0, 157)}...` : oneLine;
}

/**
 * Rule: JavaScript Console Errors
 *
 * Reports uncaught exceptions and console errors observed while the page
 * rendered. An uncaught exception halts the script that threw it, so anything
 * later in that file never runs - which is how content, structured data or
 * canonical tags silently fail to appear for a crawler that does execute
 * JavaScript.
 *
 * This is only observable from a real browser; a static HTML parse cannot
 * report it.
 */
export const consoleErrorsRule = defineRule({
  id: 'js-console-errors',
  name: 'JavaScript Console Errors',
  description:
    'Reports uncaught JavaScript exceptions and console errors captured while rendering the page',
  category: 'js',
  weight: 8,
  requiresRender: true,
  run: (context: AuditContext) => {
    const diagnostics = context.renderDiagnostics;

    if (!diagnostics) {
      return renderRecordMissing(
        'js-console-errors',
        context,
        'console messages',
        'Rendered DOM not available - run with --cwv to capture JavaScript errors'
      );
    }

    const pageErrors = diagnostics.pageErrors.map(summarise);
    const consoleErrors = diagnostics.consoleMessages
      .filter((message) => message.level === 'error' && !isIgnorable(message))
      .map((message) => summarise(message.text));

    const details = {
      pageErrorCount: pageErrors.length,
      consoleErrorCount: consoleErrors.length,
      pageErrors: pageErrors.slice(0, 10),
      consoleErrors: consoleErrors.slice(0, 10),
    };

    // An uncaught exception is the serious case: it stops script execution.
    if (pageErrors.length > 0) {
      return fail(
        'js-console-errors',
        `${counted(pageErrors.length, 'uncaught JavaScript error')} while rendering: ${pageErrors[0]}`,
        {
          ...details,
          impact:
            'An uncaught exception halts the script that threw it, so any content, structured data or meta tags it would have written never appear to a rendering crawler.',
        }
      );
    }

    if (consoleErrors.length > 0) {
      return warn(
        'js-console-errors',
        `${counted(consoleErrors.length, 'console error')} while rendering: ${consoleErrors[0]}`,
        details
      );
    }

    return pass('js-console-errors', 'No JavaScript errors while rendering the page', details);
  },
});
