import type { AuditContext } from '../../types.js';
import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import { whyNotInSearch } from '../../pages/shown-instead.js';
import { defineRule, notMeasured, pass, warn, fail } from '../define-rule.js';

/**
 * Whether an RDFa type is one of schema.org's. A content management system
 * writes `typeof="foaf:Image"` on every image by itself: that is another
 * vocabulary, which search engines build no rich result from. A type without a
 * prefix takes the vocabulary of the `vocab` around it.
 */
function isSchemaOrgType($: CheerioAPI, el: Element): boolean {
  const vocab = $(el).closest('[vocab]').attr('vocab');
  return ($(el).attr('typeof') ?? '').split(/\s+/).some((type) =>
    type.includes(':') ? /^(?:schema:|https?:\/\/schema\.org\/)/i.test(type) : type !== '' && (vocab === undefined || /schema\.org/i.test(vocab))
  );
}

/**
 * Rule: Check JSON-LD or microdata structured data exists
 */
export const structuredDataPresentRule = defineRule({
  id: 'schema-present',
  name: 'Structured Data Present',
  description:
    'Checks that JSON-LD or microdata structured data exists on the page',
  category: 'schema',
  weight: 25,
  run: async (context: AuditContext) => {
    const { $ } = context;

    // Check for JSON-LD structured data
    const jsonLdScripts = $('script[type="application/ld+json"]');
    const hasJsonLd = jsonLdScripts.length > 0;

    // Check for microdata
    const microdataElements = $('[itemscope]');
    const hasMicrodata = microdataElements.length > 0;

    // Check for RDFa (bonus check). An RDFa item declares its type; a bare
    // property= attribute is how Open Graph tags are written, and counting
    // those told pages with no structured data at all that they had RDFa.
    const rdfaElements = $('[typeof]');
    const hasRdfa = rdfaElements.length > 0;

    if (!hasJsonLd && !hasMicrodata && !hasRdfa) {
      const hidden = whyNotInSearch(context);
      if (hidden) {
        return notMeasured('schema-present', `No structured data, and ${hidden}, so no search result could show any`, { jsonLdCount: 0, microdataCount: 0, rdfaCount: 0 }, 'not-applicable');
      }
      return fail(
        'schema-present',
        'No structured data found on the page (JSON-LD, microdata, or RDFa)',
        {
          jsonLdCount: 0,
          microdataCount: 0,
          rdfaCount: 0,
        }
      );
    }

    const formats: string[] = [];
    if (hasJsonLd) formats.push('JSON-LD');
    if (hasMicrodata) formats.push('Microdata');
    if (hasRdfa) formats.push('RDFa');

    // Prefer JSON-LD for best SEO practices
    if (hasJsonLd) {
      return pass(
        'schema-present',
        `Structured data found: ${formats.join(', ')}`,
        {
          jsonLdCount: jsonLdScripts.length,
          microdataCount: microdataElements.length,
          rdfaCount: rdfaElements.length,
          formats,
        }
      );
    }

    if (!hasMicrodata && !rdfaElements.toArray().some((el) => isSchemaOrgType($, el))) {
      const types = [...new Set(rdfaElements.toArray().map((el) => $(el).attr('typeof')?.trim() ?? ''))].filter(Boolean);
      return warn(
        'schema-present',
        `The only structured data is RDFa of another vocabulary than schema.org (${types.slice(0, 3).join(', ')}), which search engines show no rich results for`,
        {
          jsonLdCount: 0,
          microdataCount: 0,
          rdfaCount: rdfaElements.length,
          formats,
          types: types.slice(0, 10),
          recommendation: 'Add JSON-LD with the schema.org type that fits the page',
        }
      );
    }

    // Microdata or RDFa present but no JSON-LD (warn, as JSON-LD is preferred)
    return warn(
      'schema-present',
      `Structured data found (${formats.join(', ')}), but consider using JSON-LD for better compatibility`,
      {
        jsonLdCount: 0,
        microdataCount: microdataElements.length,
        rdfaCount: rdfaElements.length,
        formats,
        recommendation: 'JSON-LD is recommended over microdata and RDFa',
      }
    );
  },
});
