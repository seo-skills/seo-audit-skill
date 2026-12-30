/** One path segment that names an error page, a bot check or a notice in place of the page asked for */
const ERROR_SEGMENT =
  /^(?:404|errors?|error-?pages?|page-?not-?found|not-?found|maintenance|access-?denied|human-?test|captcha|blocked-cookies|unsupported-?browser)(?:\.\w{2,5})?$/i;

function namesError(url: string): boolean {
  try {
    return new URL(url).pathname.split('/').some((segment) => ERROR_SEGMENT.test(segment));
  } catch {
    return false;
  }
}

/**
 * Whether a redirect ended on an error page or a bot check (`/ErrorPage`,
 * `/human-test/continue`, `/error/maintenance.html`), which is no address of
 * the page asked for. A link to such a page itself goes where it says.
 */
export function endsAtErrorPage(from: string, to: string): boolean {
  return namesError(to) && !namesError(from);
}
