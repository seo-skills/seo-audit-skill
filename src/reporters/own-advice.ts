/**
 * What a check itself says to do about a finding: `suggestion` or
 * `recommendation` in its details. It has seen the page, so it goes before the
 * check's general text (`fix-suggestions.ts`), except where it says less.
 *
 * Read here and nowhere else, so every report, the dashboard and MCP agree. It
 * is read from the details, so audits stored before have it too. Pure and
 * small: `ui/` imports it as well.
 */

/** Checks whose general text says all that their own does, and more: a second way out, or a case the own text is silent about */
const GENERAL_SAYS_MORE = new Set([
  'a11y-button-name',
  'a11y-focus-visible',
  'a11y-touch-targets',
  'core-canonical-attributes',
  'core-canonical-conflicting',
  'core-canonical-header',
  'core-canonical-multiple',
  'core-canonical-outside-head',
  'core-nosnippet',
  'crawl-canonical-to-noindex',
  'crawl-pagination-orphaned',
  'eeat-ymyl-detection',
  'geo-ai-bot-access',
  'i18n-hreflang-to-broken',
  // Theirs is about one of the errors or requests, and the finding may hold others
  'js-console-errors',
  'js-failed-requests',
  'links-anchor-text',
  'links-local-file',
  'links-localhost',
  // `fix-kinds.ts` has the same advice as an instruction; the check's opens with what is in order
  'perf-font-loading',
  'perf-preconnect-unused',
  'security-brand-impersonation',
  'security-sri',
  'security-ssl-protocol',
]);

/** Texts that name a problem or a wish and not what to do, by check */
const SAYS_LITTLE: Record<string, RegExp> = {
  'a11y-landmark-regions': /^Add landmark regions for better screen reader navigation/,
  'core-robots-meta': /^Remove restrictive directives unless/,
  'crawl-canonical-redirect': /^Update canonical to point to a valid URL$/,
  // The general text has the scheme and the www host too, which the check adds only sometimes
  'crawl-sitemap-domain': /^Review and remove cross-domain URLs from the sitemap$/,
  'links-excessive': /^Consider reducing links/,
  'schema-present': /^JSON-LD is recommended over/,
  'security-ssl-expiry': /^Renew the certificate now$/,
};

/** Fewer words are a value, as in `strict-origin-when-cross-origin`, and not advice */
const FEWEST_WORDS = 3;

/** The advice a finding's details carry, whatever it is worth; site text in it can hold no line break or control character */
export function adviceText(details: Record<string, unknown> | null | undefined): string {
  const text = details?.['suggestion'] ?? details?.['recommendation'];
  return typeof text === 'string' ? text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').trim() : '';
}

/** What the check says to do about this finding; null where it says nothing, or less than its general text */
export function ownAdvice({ ruleId, details }: { ruleId: string; details?: Record<string, unknown> | null | undefined }): string | null {
  const text = adviceText(details);
  if (text.split(/\s+/).length < FEWEST_WORDS || GENERAL_SAYS_MORE.has(ruleId) || SAYS_LITTLE[ruleId]?.test(text)) return null;
  return text;
}

/** The fields of a finding's details that hold its advice: a text report prints it as the fix, and not a second time */
export const ADVICE_FIELDS: ReadonlySet<string> = new Set(['suggestion', 'recommendation']);
