import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { isHomepageUrl } from '../content/page-kind.js';
import { isSignInUrl } from '../visitor-url.js';
import { addsLanguage, changesLanguage } from '../language-redirect.js';
import { pageRedirectChain } from './page-chain.js';

/** HTTP status codes that represent permanent redirects */
const PERMANENT_REDIRECTS = new Set([301, 308]);

/** HTTP status codes that represent temporary redirects */
const TEMPORARY_REDIRECTS = new Set([302, 303, 307]);

/**
 * Rule: Redirect Type Check
 *
 * Validates the HTTP redirect type for SEO best practices.
 * Permanent redirects (301/308) pass link equity to the destination.
 * Temporary redirects (302/303/307) do not reliably pass link equity,
 * so they should only be used for genuinely temporary situations.
 */
export const redirectTypeRule = defineRule({
  id: 'redirect-type',
  name: 'Redirect Type',
  description: 'Checks that redirects use permanent (301/308) status codes for SEO',
  category: 'redirect',
  weight: 12,
  run: (context: AuditContext) => {
    // The page's own status is the final one, after the fetcher followed any
    // redirects, so it can never be a 3xx. The hops live in the chain.
    const redirectChain = pageRedirectChain(context);

    if (!redirectChain || redirectChain.length === 0) {
      return notMeasured('redirect-type', 'Redirect chain was not recorded for this page');
    }

    const hops = redirectChain.filter(
      (entry) => PERMANENT_REDIRECTS.has(entry.statusCode) || TEMPORARY_REDIRECTS.has(entry.statusCode)
    );

    if (hops.length === 0) {
      // `pageRedirectChain` leaves out the hop from another form of the address,
      // so the message is the same whichever form the crawl asked first
      const otherForm = context.redirectChain?.find((entry) => PERMANENT_REDIRECTS.has(entry.statusCode) || TEMPORARY_REDIRECTS.has(entry.statusCode));
      return pass('redirect-type', "The page's own address does not redirect", {
        statusCode: context.statusCode,
        ...(otherForm && { otherForm: { url: otherForm.url, statusCode: otherForm.statusCode } }),
      });
    }

    const statusCodes = hops.map((entry) => entry.statusCode);
    const temporary = hops.filter((entry) => TEMPORARY_REDIRECTS.has(entry.statusCode));

    // Permanent redirects only - good for SEO
    if (temporary.length === 0) {
      return pass(
        'redirect-type',
        `Permanent redirect (${statusCodes.join(' → ')}) correctly used`,
        { statusCodes, type: 'permanent' }
      );
    }

    // Signed in, the visitor gets the page: a permanent redirect would be wrong
    const end = finalUrlOf(context);
    if (isSignInUrl(end) && !isSignInUrl(hops[0].url)) {
      return pass('redirect-type', `Temporary redirect (${temporary.map((entry) => entry.statusCode).join(', ')}) to the sign-in page, which is the right kind`, {
        statusCodes,
        type: 'sign-in',
        signInUrl: end,
      });
    }

    // The next visitor may be sent to another language
    if (addsLanguage(hops[0].url, end)) {
      return pass('redirect-type', `Temporary redirect (${temporary.map((entry) => entry.statusCode).join(', ')}) to the page in a language, which is the right kind`, {
        statusCodes,
        type: 'language',
        languageUrl: end,
      });
    }

    const codes = temporary.map((entry) => entry.statusCode).join(', ');
    const temporaryHops = temporary.map((entry) => ({ url: entry.url, statusCode: entry.statusCode }));
    if (changesLanguage(hops[0].url, end)) {
      return warn('redirect-type', `Temporary redirect (${codes}) to the version for another country or language; a crawler elsewhere cannot see the one asked for`, {
        statusCodes,
        type: 'other-language',
        temporaryHops,
        languageUrl: end,
        recommendation: 'Serve each version at its own address to everyone, and offer the visitor a switch instead of a redirect. A permanent redirect here would hide the version for good.',
      });
    }
    // Every wrong address sent to the front page: a permanent redirect would only fix that in place
    if (isHomepageUrl(end) && !isHomepageUrl(hops[0].url)) {
      return warn('redirect-type', `Temporary redirect (${codes}) from an inner address to the home page, which search engines may read as a missing page`, {
        statusCodes,
        type: 'homepage',
        temporaryHops,
        recommendation: 'Where the address never existed, correct the links to it and answer 404. Where the page moved, redirect (301 or 308) to the page that took its place.',
      });
    }

    // Temporary redirect - not ideal for SEO
    return warn(
      'redirect-type',
      `Temporary redirect (${temporary.map((entry) => entry.statusCode).join(', ')}) detected; use 301 or 308 for permanent moves to preserve link equity`,
      {
        statusCodes,
        type: 'temporary',
        temporaryHops: temporary.map((entry) => ({ url: entry.url, statusCode: entry.statusCode })),
        recommendation: 'Change to 301 (Moved Permanently) or 308 (Permanent Redirect) if the move is permanent. Where the address never existed, correct the links to it and answer 404',
      }
    );
  },
});
