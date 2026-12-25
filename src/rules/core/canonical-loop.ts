import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';

/**
 * Normalize a URL for comparison by lowercasing and removing trailing slashes.
 */
function normalizeUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.href.replace(/\/$/, '').toLowerCase();
  } catch {
    return url.replace(/\/$/, '').toLowerCase();
  }
}

/**
 * Rule: Canonicalized page (advisory note)
 *
 * Notes when a page's canonical names another URL. That is a statement, not
 * a fault: the page asks search engines to index the other URL instead
 * (Google Search Central, "How to specify a canonical URL"), which is right
 * for a print view or a filtered listing and wrong for a page meant to rank.
 * Only the site owner knows which, so the note never moves the score, and its
 * worst result is a warning, so a `fail_ci` gate on it cannot fail.
 *
 * This rule's id once named a loop check, and kept it so existing config
 * overrides still resolve. Real loops (A names B, B names A) need both pages
 * and are reported by `crawl-canonical-loop`.
 */
export const canonicalLoopRule = defineRule({
  id: 'core-canonical-loop',
  name: 'Canonicalized Page',
  description: 'Notes a page whose canonical names another URL, so search engines index that URL instead; loops are crawl-canonical-loop',
  category: 'core',
  weight: 7,
  advisory: true,
  // A note for good: whether a page should be canonicalized elsewhere is the
  // site's decision, so this never joins the score
  informational: true,
  run: async (context: AuditContext) => {
    const { $ } = context;
    // Resolve against the document's base; compare with the URL that served
    // the page, which is what a self-reference names after a redirect
    const url = finalUrlOf(context);
    const base = baseUrlOf(context);

    const canonicalHref = $('link[rel="canonical"]').first().attr('href')?.trim();

    // No canonical tag
    if (!canonicalHref) {
      return pass(
        'core-canonical-loop',
        'No canonical tag present',
        { canonicalFound: false }
      );
    }

    // Resolve to absolute URL
    let canonicalUrl: URL;
    try {
      canonicalUrl = new URL(canonicalHref, base);
    } catch {
      return pass(
        'core-canonical-loop',
        'Canonical URL could not be parsed',
        { canonicalHref }
      );
    }

    const normalizedPage = normalizeUrl(url);
    const normalizedCanonical = normalizeUrl(canonicalUrl.href);

    // Self-referencing canonical is correct and expected
    if (normalizedPage === normalizedCanonical) {
      return pass(
        'core-canonical-loop',
        'Canonical is self-referencing (best practice)',
        {
          pageUrl: url,
          canonicalUrl: canonicalUrl.href,
          selfReferencing: true,
        }
      );
    }

    // A note, not a fault: whether this page should fold into another is
    // the owner's call
    return warn(
      'core-canonical-loop',
      `Page is canonicalized to another URL (${canonicalUrl.href}); search engines index that URL instead of this one`,
      {
        pageUrl: url,
        canonicalUrl: canonicalUrl.href,
        selfReferencing: false,
        recommendation:
          'Nothing to fix if this page should fold into that URL. If this page should rank on its own, point its canonical at itself.',
      }
    );
  },
});
