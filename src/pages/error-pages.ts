/**
 * What an audit says about a URL that answered 4xx or 5xx.
 *
 * Such an answer is not one of the site's pages: a "Not found" text is not
 * thin content, and a server error without a title is not a page missing its
 * title. Judged by every rule, 73 error URLs of one 5,000-page crawl carried
 * 3,129 findings about content nobody publishes. So only the rules that read
 * the answer itself run on it: its status, how long it took, and the
 * redirects that led to it. The links that point to it are reported on the
 * pages that carry them (`links-broken-internal`), and the URL keeps its row
 * in the page list with everything the crawl recorded about it.
 */
export const ERROR_PAGE_RULES: ReadonlySet<string> = new Set([
  'geo-pay-per-crawl',
  'redirect-broken',
  'redirect-loop',
  'redirect-type',
  'technical-4xx-non-404',
  'technical-server-error',
  'technical-timeout',
]);

/** Whether a page's last answer was an error */
export const isErrorPage = ({ statusCode }: { statusCode: number }): boolean => statusCode >= 400;
