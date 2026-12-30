import type { AuditContext } from '../types.js';

/** What a protection service writes on the page it sends in place of the site's own, and nothing else does */
const PROTECTION_PAGE = new RegExp(
  [
    // The challenge ("Just a moment..."), which sets this before its script runs
    String.raw`window\._cf_chl_opt\b`,
    // "Sorry, you have been blocked"
    String.raw`data-translate="block_headline"`,
    String.raw`\b(?:geo|ct)\.captcha-delivery\.com\b`,
    String.raw`/_Incapsula_Resource\?`,
    String.raw`\bid="px-captcha"`,
    // A script check that is the whole page. A site may load the same script on
    // its own pages, after a head and a body of its own
    String.raw`<body[^>]*>\s*<script[^>]*>\s*window\.KPSDK\s*=`,
    // "Checking your browser...": the puzzle's settings, then its script
    String.raw`\bwindow\.HASHCASH_CONFIG\s*=[\s\S]*/__challenge/`,
    // "Access Denied", refused before the site was asked. The page writes its punctuation as entities
    String.raw`<h1>\s*Access Denied\s*</h1>[\s\S]*errors(?:\.|&#46;)edgesuite(?:\.|&#46;)net`,
  ].join('|'),
  'i'
);

/** The settings of a challenge or a captcha, which only the page sent in place of the site's holds, and its script */
const WAF_PAGE = /\bwindow\.gokuProps\s*=[\s\S]*\bawswaf\.com\/[^"'\s]*\/(?:challenge|captcha)\.js/;

/**
 * The statuses such a page is sent with. 202 is a challenge and 405 a captcha
 * of AWS WAF ("How the AWS WAF CAPTCHA and Challenge rule actions work"), 400 and
 * 429 a script check.
 */
const PROTECTION_STATUSES: ReadonlySet<number> = new Set([202, 400, 403, 405, 429, 503]);

/**
 * Whether bot protection answered this audit in place of the site: the
 * status is then what our crawler was given, and says nothing about what
 * visitors or search engines get.
 *
 * Read from the service's own header or its page, never from the status or a
 * phrase alone. A site may carry the script of the same service on every page,
 * its own 403 included, so that script is no sign.
 */
export function isBotProtection(context: Pick<AuditContext, 'statusCode' | 'headers' | 'html'>): boolean {
  const { statusCode, headers } = context;
  if (!PROTECTION_STATUSES.has(statusCode)) return false;
  if (headers['cf-mitigated'] === 'challenge' || /^(?:challenge|captcha)$/.test(headers['x-amzn-waf-action'] ?? '')) return true;
  return PROTECTION_PAGE.test(context.html) || WAF_PAGE.test(context.html);
}
