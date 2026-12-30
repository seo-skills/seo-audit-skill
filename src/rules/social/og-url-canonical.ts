import type { AuditContext } from '../../types.js';
import { countedUnder, defineRule, pass, fail, notMeasured } from '../define-rule.js';
import { findOgTag } from './open-graph.js';
import { withUpperCaseEscapes } from '../url-text.js';
import { headTags$ } from '../htmlval/head-source.js';
import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';

/**
 * Normalize URL for comparison
 * Removes trailing slashes and lowercases the hostname
 */
function normalizeUrl(urlString: string): string {
  try {
    const url = new URL(urlString);
    // Lowercase hostname, remove trailing slash from pathname
    let normalized = `${url.protocol}//${url.hostname.toLowerCase()}`;
    if (url.port) {
      normalized += `:${url.port}`;
    }
    // Remove trailing slash unless it's just the root
    let pathname = url.pathname;
    if (pathname.length > 1 && pathname.endsWith('/')) {
      pathname = pathname.slice(0, -1);
    }
    normalized += pathname;
    // Include search params if present
    if (url.search) {
      normalized += url.search;
    }
    return withUpperCaseEscapes(normalized);
  } catch {
    return urlString.toLowerCase();
  }
}

function resolveAgainst(href: string, pageUrl: string): string {
  try {
    return new URL(href, pageUrl).href;
  } catch {
    return href;
  }
}

/**
 * Rule: Check that og:url matches the canonical URL
 *
 * The og:url should match the canonical URL to ensure consistent
 * signals to search engines and social platforms.
 *
 * Only a page with both can be compared. A missing og:url is social-og-url's
 * finding (or social-og-title's, when the page has no Open Graph tags), and a
 * missing canonical is core-canonical-present's, so neither is charged again
 * here.
 */
export const ogUrlCanonicalRule = defineRule({
  id: 'social-og-url-canonical',
  name: 'Open Graph URL Matches Canonical',
  description:
    'Checks that og:url matches the canonical URL for consistent SEO signals',
  category: 'social',
  weight: 1,
  run: async (context: AuditContext) => {
    const { $ } = context;

    // Get og:url
    // Either attribute counts: social-og-url reports a name= deviation once.
    // og:url counts only when written in <head>; the canonical is read
    // wherever it is, as the canonical rules read it
    const ogUrl = findOgTag(headTags$(context), 'og:url')?.content;

    // Get canonical URL, resolved against the page: a relative canonical is
    // valid and names the same URL as its absolute form
    const canonicalHref = $('link[rel="canonical"]').first().attr('href')?.trim();
    const canonical = canonicalHref ? resolveAgainst(canonicalHref, baseUrlOf(context)) : canonicalHref;

    // Either is missing: nothing to compare, and each absence has its own rule
    if (!ogUrl || !canonical) {
      return notMeasured(
        'social-og-url-canonical',
        !ogUrl && !canonical
          ? 'Neither og:url nor a canonical URL to compare'
          : !ogUrl
            ? 'No og:url to compare with the canonical; social-og-url reports it'
            : 'No canonical URL to compare og:url with; core-canonical-present reports it',
        { hasOgUrl: Boolean(ogUrl), hasCanonical: Boolean(canonical), ...(ogUrl && { ogUrl }), ...(canonical && { canonical }) },
        'not-applicable'
      );
    }

    // Both exist - compare them
    // A relative og:url is social-og-url's finding; what it names is compared here
    const resolvedOgUrl = resolveAgainst(ogUrl, baseUrlOf(context));
    const normalizedOgUrl = normalizeUrl(resolvedOgUrl);
    const normalizedCanonical = normalizeUrl(canonical!);

    if (normalizedOgUrl === normalizedCanonical) {
      return pass(
        'social-og-url-canonical',
        'og:url matches canonical URL',
        {
          hasOgUrl: true,
          hasCanonical: true,
          ogUrl,
          canonical,
          match: true,
        }
      );
    }

    // Same address, other scheme: the canonical is the wrong one of the two
    const page = finalUrlOf(context);
    const scheme = (address: string) => address.split(':')[0].toLowerCase();
    if (
      normalizedOgUrl.replace(/^https?:/, '') === normalizedCanonical.replace(/^https?:/, '') &&
      scheme(canonical) !== scheme(page) &&
      scheme(resolvedOgUrl) === scheme(page)
    ) {
      return countedUnder(
        'social-og-url-canonical',
        'core-canonical-http-mismatch',
        `og:url (${ogUrl}) and the canonical (${canonical}) differ only in http and https`,
        { hasOgUrl: true, hasCanonical: true, ogUrl, canonical, match: false }
      );
    }

    // URLs don't match
    return fail(
      'social-og-url-canonical',
      `og:url (${ogUrl}) does not match canonical URL (${canonical})`,
      {
        hasOgUrl: true,
        hasCanonical: true,
        ogUrl,
        canonical,
        normalizedOgUrl,
        normalizedCanonical,
        match: false,
      }
    );
  },
});
