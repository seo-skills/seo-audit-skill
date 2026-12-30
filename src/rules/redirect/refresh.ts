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

/**
 * Only the start of a value is read. A real refresh is a delay and a URL;
 * the cap keeps a page that sends megabytes there from costing more.
 */
export const MAX_REFRESH_CHARS = 4096;

/** ASCII whitespace as WHATWG defines it: tab, line feed, form feed, carriage return and space; not a no-break space */
function isAsciiWhitespace(code: number): boolean {
  return code === 0x09 || code === 0x0a || code === 0x0c || code === 0x0d || code === 0x20;
}

function isDigit(code: number): boolean {
  return code >= 0x30 && code <= 0x39;
}

/**
 * Read a refresh value the way the shared declarative refresh steps do, in
 * one pass: leading digits are the delay (a fraction is ignored), then `;`,
 * `,` or ASCII whitespace, an optional `url=`, and the URL, cut at a closing
 * quote when it opens with one. A value that does not start with a number
 * (or a `.`) is ignored by browsers, so it is null here, as is one whose
 * delay is followed by anything else. The URL is trimmed of the C0 controls
 * and spaces the URL parser strips; an empty one reloads the page, as the
 * document's own URL.
 */
export function parseRefresh(content: string): Refresh | null {
  const input = content.slice(0, MAX_REFRESH_CHARS);
  const end = input.length;
  let at = 0;
  const skipWhitespace = () => {
    while (at < end && isAsciiWhitespace(input.charCodeAt(at))) at++;
  };

  skipWhitespace();
  const digitsFrom = at;
  while (at < end && isDigit(input.charCodeAt(at))) at++;
  if (at === digitsFrom && input[at] !== '.') return null;
  const delay = at === digitsFrom ? 0 : parseInt(input.slice(digitsFrom, at), 10);
  // A fraction: digits and dots, ignored
  while (at < end && (isDigit(input.charCodeAt(at)) || input[at] === '.')) at++;

  if (at < end) {
    if (input[at] !== ';' && input[at] !== ',' && !isAsciiWhitespace(input.charCodeAt(at))) return null;
    skipWhitespace();
    if (input[at] === ';' || input[at] === ',') at++;
    skipWhitespace();
  }

  // An optional `url`, whitespace, `=`, whitespace. Without the `=`, the
  // value from the `u` on is the URL, as written.
  let target: string;
  let quoted = true;
  if (input.slice(at, at + 3).toLowerCase() === 'url') {
    let next = at + 3;
    while (next < end && isAsciiWhitespace(input.charCodeAt(next))) next++;
    if (input[next] === '=') {
      at = next + 1;
      skipWhitespace();
    } else {
      quoted = false;
    }
  }
  target = input.slice(at);
  const quote = target[0];
  if (quoted && (quote === '"' || quote === "'")) {
    const close = target.indexOf(quote, 1);
    target = close === -1 ? target.slice(1) : target.slice(1, close);
  }

  // Leading and trailing C0 controls and spaces, as the URL parser drops them
  let from = 0;
  let to = target.length;
  while (from < to && target.charCodeAt(from) <= 0x20) from++;
  while (to > from && target.charCodeAt(to - 1) <= 0x20) to--;
  target = target.slice(from, to);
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
