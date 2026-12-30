import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { imageAltOf, shownText } from '../../crawler/fetcher.js';
import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';
import { counted } from '../count.js';

interface InsecureLink {
  /** Link href */
  href: string;
  /** What the link shows (truncated): its text, or the alt text of its images */
  text: string;
  /** Current rel attribute */
  rel: string;
  /** Missing noopener */
  missingNoopener: boolean;
  /** Missing noreferrer */
  missingNoreferrer: boolean;
}

/**
 * Rule: External Link Security (advisory)
 *
 * Checks that external links with target="_blank" have rel="noopener"
 * and optionally "noreferrer" to prevent security and privacy issues.
 *
 * - noopener: Prevents new page from accessing window.opener (security)
 * - noreferrer: Also prevents passing referrer header (privacy)
 *
 * Browsers now apply noopener to target="_blank" on their own. WHATWG HTML,
 * "get an element's noopener"
 * (https://html.spec.whatwg.org/multipage/links.html): when the link types do
 * not include `opener` and the target is `_blank`, noopener is true. MDN's
 * browser-compat data (`html.elements.a.implicit_noopener`) lists Chrome 88,
 * Firefox 79 and Safari 12.1, and Lighthouse dropped its audit. The missing
 * rel is reported for older browsers, not scored.
 */
export const externalLinksSecurityRule = defineRule({
  id: 'security-external-links',
  name: 'External Link Security',
  description: 'Checks external target="_blank" links for noopener and noreferrer',
  category: 'security',
  weight: 3,
  advisory: true,
  informational: true,
  run: (context: AuditContext) => {
    const { $ } = context;
    // The page's own host is the one that served it; hrefs resolve against its base
    const url = finalUrlOf(context);
    const pageHost = new URL(url).hostname;

    const insecureLinks: InsecureLink[] = [];
    let totalBlankLinks = 0;

    $('a[target="_blank"]').each((_, el) => {
      const $link = $(el);
      const href = $link.attr('href') || '';

      // Skip non-navigating links
      if (!href || href.startsWith('#') || href.startsWith('javascript:') ||
          href.startsWith('mailto:') || href.startsWith('tel:')) {
        return;
      }

      totalBlankLinks++;

      // Check if external
      try {
        const linkHost = new URL(href, baseUrlOf(context)).hostname;
        if (linkHost === pageHost) return; // Internal link
      } catch {
        return; // Invalid URL, skip
      }

      const rel = ($link.attr('rel') || '').toLowerCase();
      const relParts = rel.split(/\s+/).filter(Boolean);

      const hasNoopener = relParts.includes('noopener');
      const hasNoreferrer = relParts.includes('noreferrer');

      // noreferrer implies noopener in modern browsers, so either is acceptable
      if (!hasNoopener && !hasNoreferrer) {
        insecureLinks.push({
          href,
          text: (shownText($link) || imageAltOf($, $link)).slice(0, 50) || '[no text]',
          rel: rel || '[none]',
          missingNoopener: true,
          missingNoreferrer: true,
        });
      }
    });

    if (insecureLinks.length === 0) {
      return pass('security-external-links', 'All external target="_blank" links have noopener/noreferrer', {
        checkedLinks: totalBlankLinks,
      });
    }

    return warn(
      'security-external-links',
      `${counted(insecureLinks.length, 'external link')} with target="_blank" missing noopener/noreferrer`,
      {
        insecureLinks: insecureLinks.slice(0, 10),
        totalInsecure: insecureLinks.length,
        totalBlankLinks,
      }
    );
  },
});
