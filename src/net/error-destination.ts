/** One path segment that names an error page, a bot check or a notice in place of the page asked for */
const ERROR_SEGMENT =
  /^(?:404|errors?|error-?pages?|page-?not-?found|not-?found|maintenance|access-?denied|human-?test|captcha|blocked-cookies|px-show|unsupported-?browser)(?:\.\w{2,5})?$/i;

/** A host kept for the bot check itself: `unblock.example.gov` */
const CHECK_HOST = /^(?:unblock|captcha)\./i;

function namesError(url: string): boolean {
  try {
    const { hostname, pathname } = new URL(url);
    return CHECK_HOST.test(hostname) || pathname.split('/').some((segment) => ERROR_SEGMENT.test(segment));
  } catch {
    return false;
  }
}

/** LinkedIn sends the reader of a deleted article to a general page with `?trk=article_not_found` */
const GONE_VALUE = /^[a-z]+_not_found$/i;

/** Whether a redirect ended on an address that says the page asked for is gone */
export function endsAsGone(from: string, to: string): boolean {
  const says = (url: string) => URL.canParse(url) && [...new URL(url).searchParams.values()].some((value) => GONE_VALUE.test(value));
  return says(to) && !says(from);
}

/**
 * Whether a redirect ended on an error page or a bot check (`/ErrorPage`,
 * `/human-test/continue`, `/error/maintenance.html`), which is no address of
 * the page asked for. A link to such a page itself goes where it says.
 */
export function endsAtErrorPage(from: string, to: string): boolean {
  return (namesError(to) && !namesError(from)) || endsAsGone(from, to);
}
