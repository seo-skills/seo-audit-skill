import type { AuditContext } from '../../types.js';
import { defineRule, pass } from '../define-rule.js';
import { baseUrlOf } from '../../crawler/url-filter.js';
import { agree, counted } from '../count.js';

export const hreflangXDefaultRule = defineRule({
  id: 'i18n-hreflang-x-default',
  name: 'Language Alternate Same as x-default',
  description:
    'Reports when an hreflang language annotation targets the same URL as x-default',
  category: 'i18n',
  weight: 1,
  // It never warns: scored, it would only add points
  advisory: true,
  informational: true,
  run: (context: AuditContext) => {
    const { $ } = context;

    const hreflangElements = $('link[rel="alternate"][hreflang]');
    if (hreflangElements.length === 0) {
      return pass('i18n-hreflang-x-default', 'No hreflang tags found', {
        count: 0,
      });
    }

    const normalize = (href: string): string => {
      try {
        return new URL(href, baseUrlOf(context)).href;
      } catch {
        return href;
      }
    };

    const xDefaultUrls = new Set<string>();
    const overlapping: Array<{ hreflang: string; href: string }> = [];
    const languageAnnotations: Array<{ hreflang: string; href: string }> = [];

    hreflangElements.each((_, el) => {
      const $el = $(el);
      const hreflang = ($el.attr('hreflang') || '').trim().toLowerCase();
      const href = ($el.attr('href') || '').trim();

      if (!hreflang || !href) return;

      if (hreflang === 'x-default') {
        xDefaultUrls.add(normalize(href));
      } else {
        languageAnnotations.push({ hreflang, href });
      }
    });

    if (xDefaultUrls.size === 0) {
      return pass('i18n-hreflang-x-default', 'No x-default hreflang annotation found', {
        count: hreflangElements.length,
        hasXDefault: false,
      });
    }

    for (const annotation of languageAnnotations) {
      if (xDefaultUrls.has(normalize(annotation.href))) {
        overlapping.push(annotation);
      }
    }

    if (overlapping.length > 0) {
      return pass(
        'i18n-hreflang-x-default',
        `${counted(overlapping.length, 'hreflang annotation')} also ${agree(overlapping.length, 'targets', 'target')} the x-default URL`,
        {
          count: hreflangElements.length,
          hasXDefault: true,
          alsoXDefault: true,
          overlapping: overlapping.slice(0, 10),
        }
      );
    }

    return pass(
      'i18n-hreflang-x-default',
      'No hreflang annotation duplicates the x-default target',
      {
        count: hreflangElements.length,
        hasXDefault: true,
        alsoXDefault: false,
      }
    );
  },
});
