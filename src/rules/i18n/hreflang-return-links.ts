import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { selfReference } from './self-reference.js';

/**
 * Rule: Hreflang Return Links (Self-Referencing)
 *
 * Checks if hreflang annotations include a self-referencing link.
 * Google requires every page in an hreflang set to include a self-referencing
 * hreflang tag. Without it, search engines cannot confirm the relationship
 * between language versions.
 *
 * A valid self-reference means a <link rel="alternate" hreflang="xx" href="...">
 * where href matches the current page URL, or its canonical when that is
 * another address.
 *
 * Reference: https://developers.google.com/search/docs/specialty/international/localized-versions
 */
export const hreflangReturnLinksRule = defineRule({
  id: 'i18n-hreflang-return-links',
  name: 'Hreflang Return Links',
  description: 'Checks if hreflang annotations include self-referencing link for the current page',
  category: 'i18n',
  weight: 12,
  run: (context: AuditContext) => {
    const { $ } = context;
    const hreflangElements = $('link[rel="alternate"][hreflang]');

    if (hreflangElements.length === 0) {
      return pass('i18n-hreflang-return-links', 'No hreflang tags found (nothing to check)', {
        count: 0,
      });
    }

    const hreflangUrls: Array<{ hreflang: string; href: string }> = [];
    let hasSelfReference = false;

    const self = selfReference(context);
    if (!self) {
      return pass('i18n-hreflang-return-links', 'Cannot parse current URL for comparison', {
        url: finalUrlOf(context),
      });
    }
    const { canonicalElsewhere } = self;

    hreflangElements.each((_, el) => {
      const $el = $(el);
      const hreflang = $el.attr('hreflang') || '';
      const href = $el.attr('href') || '';

      hreflangUrls.push({ hreflang, href });

      if (href && self.names(href)) hasSelfReference = true;
    });

    if (hasSelfReference) {
      return pass(
        'i18n-hreflang-return-links',
        'Hreflang set includes self-referencing link for current page',
        {
          count: hreflangUrls.length,
          hreflangUrls,
          hasSelfReference: true,
        }
      );
    }

    return warn(
      'i18n-hreflang-return-links',
      canonicalElsewhere
        ? `Hreflang set does not include this page's canonical address: ${canonicalElsewhere}`
        : 'Hreflang set does not include a self-referencing link for the current page',
      {
        count: hreflangUrls.length,
        hreflangUrls,
        hasSelfReference: false,
        currentUrl: finalUrlOf(context),
        ...(canonicalElsewhere && { canonicalUrl: canonicalElsewhere }),
        recommendation: `Add a <link rel="alternate" hreflang="xx" href="..."> pointing to ${canonicalElsewhere ? 'the canonical address' : 'the current page URL'}`,
      }
    );
  },
});
