import type { AuditContext, ConsoleMessageInfo } from '../../types.js';
import { defineRule, pass, warn, fail, renderRecordMissing } from '../define-rule.js';
import { counted } from '../count.js';
import { protectionAnswered } from './utils/refresh-page.js';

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

/** What a Content-Security-Policy stopped, by the browser's word for it; what a visitor misses first comes first */
const REFUSED_KINDS: Array<[kind: string, wording: RegExp]> = [
  ['frame', /\bframing\b|refused to frame/i],
  ['media', /\b(?:load|loading) (?:the )?media\b/i],
  ['image', /\b(?:load|loading) (?:the )?image\b/i],
  ['inline script', /inline script|inline event handler|javascript: url/i],
  ['script', /\b(?:load|loading) (?:the )?script\b|creat(?:e|ing) a worker/i],
  ['inline style', /inline style/i],
  ['stylesheet', /\b(?:load|loading) (?:the )?stylesheet\b/i],
  ['font', /\b(?:load|loading) (?:the )?font\b/i],
  ['form', /send(?:ing)? form data/i],
  ['connection', /\bconnect(?:ing)?\b/i],
];

/** One host, or the page's own inline code, that the policy stopped, and what for */
interface Refusal {
  kind: string;
  /** Absent for inline code */
  host?: string;
}

/**
 * What a console error says the page's Content-Security-Policy stopped; null
 * for any other error, and for a report-only policy, which stops nothing.
 * Chrome words it "Framing 'https://…' violates the following Content
 * Security Policy directive" or "Refused to frame …".
 */
function refusalOf(text: string): Refusal | null {
  if (/^\s*\[Report Only\]/i.test(text) || !/violates the (?:following|document's) Content Security Policy/i.test(text)) return null;
  // The directive quoted after it names kinds and hosts of its own
  const said = text.slice(0, text.search(/violates the (?:following|document's)/i));
  const kind = REFUSED_KINDS.findIndex(([, wording]) => wording.test(said));
  const address = /https?:\/\/[^\s'"]+|wss?:\/\/[^\s'"]+/i.exec(said)?.[0].replace(/\.$/, '');
  return { kind: kind === -1 ? 'request' : REFUSED_KINDS[kind][0], ...(address && URL.canParse(address) && { host: new URL(address).host }) };
}

/** Each host once per kind, in the order of `REFUSED_KINDS` */
function distinctRefusals(refusals: Refusal[]): Refusal[] {
  const order = (kind: string) => (REFUSED_KINDS.findIndex(([known]) => known === kind) + REFUSED_KINDS.length + 1) % (REFUSED_KINDS.length + 1);
  return [...new Map(refusals.map((one) => [`${one.kind} ${one.host ?? ''}`, one])).values()].sort((a, b) => order(a.kind) - order(b.kind));
}

/** Refusals a message names */
const REFUSALS_NAMED = 6;

const nameRefusals = (refusals: Refusal[]): string =>
  refusals.slice(0, REFUSALS_NAMED).map(({ kind, host }) => (host ? `${host} (${kind})` : kind)).join(', ') +
  (refusals.length > REFUSALS_NAMED ? ` and ${refusals.length - REFUSALS_NAMED} more` : '');

/**
 * React found that the HTML it was sent differs from what it draws: #418, #423
 * and #425, or their words in a development build. It then draws the page
 * again in the browser, so nothing is missing from it.
 */
const HYDRATION = /Minified React error #(?:418|423|425)\b|Hydration failed because|error while hydrating|Text content does not match server-rendered HTML/i;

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
 * What the page's own Content-Security-Policy stopped is logged as an error
 * too and is none of its code: those are named by host, each once, what a
 * visitor sees missing before what only counts the visit.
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
    // The errors of the check a protection service ran are not the site's
    const blocked = diagnostics && protectionAnswered('js-console-errors', context);
    if (blocked) return blocked;

    if (!diagnostics) {
      return renderRecordMissing(
        'js-console-errors',
        context,
        'console messages',
        'Rendered DOM not available - run with --render to capture JavaScript errors'
      );
    }

    const pageErrors = diagnostics.pageErrors.map(summarise);
    const errors = diagnostics.consoleMessages.filter((message) => message.level === 'error' && !isIgnorable(message));
    // An error of the page's code comes before what its policy stopped
    const own = errors.filter((message) => !refusalOf(message.text));
    const refused = errors.filter((message) => refusalOf(message.text));
    const refusals = distinctRefusals(refused.map((message) => refusalOf(message.text)!));
    const consoleErrors = [...own, ...refused].map((message) => summarise(message.text));

    const details = {
      pageErrorCount: pageErrors.length,
      consoleErrorCount: consoleErrors.length,
      pageErrors: pageErrors.slice(0, 10),
      consoleErrors: consoleErrors.slice(0, 10),
      ...(refusals.length > 0 && { refusedByPolicyCount: refused.length, refusedByPolicy: refusals }),
    };

    // An uncaught exception is the serious case: it stops script execution.
    if (pageErrors.length > 0) {
      return fail(
        'js-console-errors',
        `${counted(pageErrors.length, 'uncaught JavaScript error')} while rendering: ${pageErrors[0]}`,
        {
          ...details,
          impact: diagnostics.pageErrors.every((text) => HYDRATION.test(text))
            ? 'The HTML from the server differs from what React draws in the browser, so React throws the part away and draws it again: the page holds its content, but later and at the cost of a second render.'
            : 'An uncaught exception halts the script that threw it, so any content, structured data or meta tags it would have written never appear to a rendering crawler.',
        }
      );
    }

    const allow = "Decide for each host whether the page needs it: add it to the directive of the Content-Security-Policy the error names, or take the tag or embed off the page.";
    if (refusals.length > 0 && own.length === 0) {
      return warn(
        'js-console-errors',
        `The page's Content-Security-Policy stopped ${nameRefusals(refusals)} while rendering (${counted(refused.length, 'console error')}, none from the page's code)`,
        { ...details, recommendation: allow }
      );
    }

    if (consoleErrors.length > 0) {
      return warn(
        'js-console-errors',
        `${counted(consoleErrors.length, 'console error')} while rendering: ${consoleErrors[0]}${refusals.length > 0 ? `; ${refused.length} of them because the page's Content-Security-Policy stopped ${nameRefusals(refusals)}` : ''}`,
        refusals.length > 0 ? { ...details, recommendation: allow } : details
      );
    }

    return pass('js-console-errors', 'No JavaScript errors while rendering the page', details);
  },
});
