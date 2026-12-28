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
  ].join('|')
);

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
  if (statusCode !== 403 && statusCode !== 429 && statusCode !== 503) return false;
  if (headers['cf-mitigated'] === 'challenge' || /^(?:challenge|captcha)$/.test(headers['x-amzn-waf-action'] ?? '')) return true;
  return PROTECTION_PAGE.test(context.html);
}
