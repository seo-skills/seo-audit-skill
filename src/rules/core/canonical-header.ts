import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';

/**
 * Rule: Detect mismatch between HTML canonical tag and HTTP Link header
 *
 * When both an HTML <link rel="canonical"> and HTTP Link header exist,
 * they should specify the same URL. Conflicting signals confuse search engines.
 *
 * `core-canonical-conflicting` scores that conflict. This rule made the same
 * comparison and scored it a second time, so it is now an advisory note: it
 * still names the two URLs, but never moves the score, and its worst result
 * is a warning.
 */
export const canonicalHeaderRule = defineRule({
  id: 'core-canonical-header',
  name: 'Canonical Header Validation',
  description: 'Notes a mismatch between the HTML canonical tag and the HTTP Link header; scored by core-canonical-conflicting',
  category: 'core',
  weight: 7,
  advisory: true,
  // A note for good: core-canonical-conflicting scores the conflict
  informational: true,
  run: async (context: AuditContext) => {
    const { $, headers } = context;

    // Get HTML canonical
    const htmlCanonical = $('link[rel="canonical"]').first().attr('href')?.trim();

    // Get HTTP Link header canonical
    // Format: <https://example.com/page>; rel="canonical"
    const linkHeader = headers['link'] || headers['Link'] || '';
    let headerCanonical: string | undefined;

    if (linkHeader) {
      const canonicalMatch = linkHeader.match(/<([^>]+)>;\s*rel=["']?canonical["']?/i);
      if (canonicalMatch) {
        headerCanonical = canonicalMatch[1].trim();
      }
    }

    // If neither exists, this rule doesn't apply (other rules check for presence)
    if (!htmlCanonical && !headerCanonical) {
      return pass(
        'core-canonical-header',
        'No conflicting canonical signals (neither HTML tag nor Link header present)',
        { htmlCanonical: null, headerCanonical: null }
      );
    }

    // If only one exists, that's fine
    if (!htmlCanonical || !headerCanonical) {
      return pass(
        'core-canonical-header',
        'Single canonical signal present (no conflict)',
        {
          htmlCanonical: htmlCanonical || null,
          headerCanonical: headerCanonical || null,
          source: htmlCanonical ? 'html' : 'header',
        }
      );
    }

    // Both exist - check if they match
    // Normalize URLs for comparison (resolved as core-canonical-conflicting
    // does: the element against the document's base URL, the header against
    // the URL that served the page; trailing slash removed, lowercased)
    const normalizeUrl = (url: string, base: string): string => {
      try {
        const parsed = new URL(url, base);
        return parsed.href.replace(/\/$/, '').toLowerCase();
      } catch {
        return url.replace(/\/$/, '').toLowerCase();
      }
    };

    const normalizedHtml = normalizeUrl(htmlCanonical, baseUrlOf(context));
    const normalizedHeader = normalizeUrl(headerCanonical, finalUrlOf(context));

    if (normalizedHtml === normalizedHeader) {
      return pass(
        'core-canonical-header',
        'HTML canonical and Link header match',
        { htmlCanonical, headerCanonical, match: true }
      );
    }

    return warn(
      'core-canonical-header',
      `Canonical mismatch: HTML tag "${htmlCanonical}" differs from Link header "${headerCanonical}" (scored under core-canonical-conflicting)`,
      {
        htmlCanonical,
        headerCanonical,
        match: false,
        recommendation: 'Use HTML canonical tag exclusively; reserve Link header for non-HTML resources like PDFs',
      }
    );
  },
});
