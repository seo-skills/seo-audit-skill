import type { RuleResult } from '../../types.js';
import { pass, warn, fail } from '../define-rule.js';

/**
 * The declarative refresh a `<meta http-equiv="refresh">` element and a
 * `Refresh` response header both perform. WHATWG HTML runs the same "shared
 * declarative refresh steps" on either: on the element's `content`, and on
 * the header's value when a document is created
 * (https://html.spec.whatwg.org/multipage/semantics.html#shared-declarative-refresh-steps).
 * Google Search reads them alike too: its meta refresh redirect may be
 * placed "in the HTTP header with server-side code" ("Redirects and Google
 * Search", https://developers.google.com/search/docs/crawling-indexing/301-redirects).
 */

/** A refresh as the browser reads it: seconds to wait, and where to go (none: reload) */
export interface Refresh {
  delay: number;
  targetUrl?: string;
}

/**
 * A refresh due after more than 72,000 seconds (20 hours) is not a timing
 * failure: WCAG 2.2 F40 and F41 apply only to a delay "less than 1 or
 * greater than 72000" failing their step 2, after Success Criterion
 * 2.2.1's 20-hour exception, and axe-core's `meta-refresh` rule passes a
 * delay over 72000 (https://www.w3.org/WAI/WCAG22/Techniques/failures/F40,
 * https://www.w3.org/WAI/WCAG22/Techniques/failures/F41).
 */
export const MAX_TIMED_REFRESH_SECONDS = 72_000;

/** ASCII whitespace as WHATWG defines it: tab, line feed, form feed, carriage return and space; not a no-break space */
const WS = '[\\t\\n\\f\\r ]';

const REFRESH_SYNTAX = new RegExp(`^${WS}*(\\d*)(?:\\.[\\d.]*)?(?:(?:${WS}*[;,]|${WS})${WS}*(.*))?$`, 's');
const URL_PREFIX = new RegExp(`^url${WS}*=${WS}*`, 'i');

/**
 * Read a refresh value the way the shared declarative refresh steps do:
 * leading digits are the delay (a fraction is ignored), then `;`, `,` or
 * ASCII whitespace, an optional `url=`, and the URL, cut at a closing quote
 * when it opens with one. A value that does not start with a number (or a
 * `.`) is ignored by browsers, so it is null here. The URL is trimmed of
 * the C0 controls and spaces the URL parser strips; an empty one reloads
 * the page, as the document's own URL.
 */
export function parseRefresh(content: string): Refresh | null {
  const match = content.match(REFRESH_SYNTAX);
  if (!match || (match[1] === '' && !new RegExp(`^${WS}*\\.`).test(content))) return null;
  const delay = match[1] === '' ? 0 : parseInt(match[1], 10);
  let target = (match[2] ?? '').replace(URL_PREFIX, '');
  const quote = target[0];
  if (quote === '"' || quote === "'") {
    const end = target.indexOf(quote, 1);
    target = end === -1 ? target.slice(1) : target.slice(1, end);
  }
  target = target.replace(/^[\u0000- ]+|[\u0000- ]+$/g, '');
  return target ? { delay, targetUrl: target } : { delay };
}

/** How a rule names the refresh it read, in its messages */
export interface RefreshLabels {
  /** Names the raw value: "Meta refresh content" */
  value: string;
  /** Starts a sentence about the refresh: "Meta refresh" */
  subject: string;
  /** Names an instant redirect: "Instant meta refresh redirect" */
  instant: string;
}

/**
 * The verdict on one refresh, the same for the element and the header.
 *
 * A refresh that moves the page at once is a redirect Google follows:
 * "Google Search interprets instant meta refresh redirects as permanent
 * redirects", and "delayed meta refresh redirects as temporary redirects"
 * (the Google page above). So an instant one only warns: a server-side 301
 * or 308 is preferred, and WCAG's H76 lists an instant refresh as a
 * sufficient technique.
 *
 * A delayed redirect, and any refresh that reloads the page, fails: WCAG 2.2
 * F40 (a redirect with a time limit) and F41 (a refresh that reloads the
 * page) are Level A failures, and axe-core's `meta-refresh` rule rates a
 * delayed refresh critical. A delayed redirect also leaves the old URL
 * indexed as a temporary one. Past `MAX_TIMED_REFRESH_SECONDS` neither
 * failure applies: a reload that far off passes, and a redirect warns, as
 * Google still reads it as temporary.
 *
 * @param ruleId - The rule reporting it
 * @param content - The element's `content`, or the header's value
 * @param labels - How messages name it
 * @param details - The rule's own details, which the delay and target join
 */
export function refreshVerdict(
  ruleId: string,
  content: string,
  labels: RefreshLabels,
  details: Record<string, unknown>
): RuleResult {
  const refresh = parseRefresh(content);
  if (!refresh) {
    return pass(ruleId, `${labels.value} "${content.slice(0, 80)}" does not start with a delay, so browsers ignore it`, details);
  }

  const { delay, targetUrl } = refresh;
  const all: Record<string, unknown> = { ...details, delay, ...(targetUrl && { targetUrl }) };
  const pastTimeLimit = delay > MAX_TIMED_REFRESH_SECONDS;

  if (!targetUrl) {
    if (pastTimeLimit) {
      return pass(ruleId, `${labels.subject} reloads the page after ${delay}s, over 20 hours, which interrupts no reader`, all);
    }
    return fail(
      ruleId,
      delay === 0
        ? `${labels.subject} reloads the page at once, again and again; remove it`
        : `${labels.subject} reloads the page every ${delay}s, which interrupts readers and assistive technology; remove it or let the reader update the page`,
      all
    );
  }

  if (pastTimeLimit) {
    return warn(
      ruleId,
      `${labels.subject} redirects after ${delay}s, over 20 hours, so it interrupts no reader, but Google treats a delayed refresh as a temporary redirect; use a server-side 301 redirect if the page has moved`,
      all
    );
  }

  if (delay > 0) {
    return fail(
      ruleId,
      `${labels.subject} redirects after ${delay}s: Google treats it as temporary, and a timed redirect interrupts readers; use a server-side 301 redirect`,
      all
    );
  }

  return warn(ruleId, `${labels.instant}: Google treats it as permanent, but a server-side 301 or 308 redirect is preferred`, all);
}
