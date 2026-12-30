import type { AuditContext } from '../../types.js';
import { defineRule, pass, fail } from '../define-rule.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { isNoindex } from '../../pages/indexability.js';
import { counted } from '../count.js';
import { isVisitorUrl } from '../visitor-url.js';

/**
 * Types that describe the page itself and give it a rich result, which noindex
 * takes away. `Organization` and `Person` are printed on every page of a site
 * and give the page none; Google shows no result for `HowTo` any more, nor one
 * for `FAQPage`.
 */
const RICH_RESULT_TYPES = [
  'Article',
  'NewsArticle',
  'BlogPosting',
  'Product',
  'Recipe',
  'Event',
  'LocalBusiness',
  'Review',
  'VideoObject',
  'Course',
  'JobPosting',
  'SoftwareApplication',
  'Book',
  'Movie',
  'MusicAlbum',
  'Dataset',
];

/**
 * Extract schema types from JSON-LD
 */
function extractSchemaTypes($: AuditContext['$']): string[] {
  const types: string[] = [];

  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      const content = $(el).html();
      if (!content) return;

      const data = JSON.parse(content);

      // Handle single object
      if (data['@type']) {
        const schemaType = Array.isArray(data['@type']) ? data['@type'] : [data['@type']];
        types.push(...schemaType);
      }

      // Handle @graph
      if (data['@graph'] && Array.isArray(data['@graph'])) {
        for (const item of data['@graph']) {
          if (item['@type']) {
            const schemaType = Array.isArray(item['@type']) ? item['@type'] : [item['@type']];
            types.push(...schemaType);
          }
        }
      }
    } catch {
      // Invalid JSON, skip
    }
  });

  return types;
}

/**
 * Rule: Schema + Noindex Conflict
 *
 * Flags pages that carry rich-result markup but are set to noindex.
 * Having schema markup on noindexed pages wastes markup effort and
 * prevents rich results from being displayed.
 */
export const schemaNoindexConflictRule = defineRule({
  id: 'crawl-schema-noindex-conflict',
  name: 'Schema + Noindex Conflict',
  description: 'Flags pages that carry rich-result markup but are set to noindex',
  category: 'crawl',
  weight: 15,
  run: async (context: AuditContext) => {
    const { $ } = context;

    const isNoindexed = isNoindex(context);
    const schemaTypes = extractSchemaTypes($);

    // Filter to only rich result types
    // Each type once: a list page names Product for every item on it
    const richResultTypes = [...new Set(schemaTypes)].filter((type) =>
      RICH_RESULT_TYPES.some((richType) => type === richType || type.endsWith('/' + richType))
    );

    // No conflict if page is indexable or has no rich result schemas
    if (!isNoindexed || richResultTypes.length === 0) {
      return pass(
        'crawl-schema-noindex-conflict',
        isNoindexed
          ? 'Page is noindexed but has no rich result schema (no conflict)'
          : richResultTypes.length > 0
            ? `Page has ${counted(richResultTypes.length, 'rich result schema type')} and is indexable`
            : 'Page has no rich result schema',
        {
          isNoindexed,
          schemaTypes,
          richResultTypes,
        }
      );
    }

    // A sign-in, account or basket page is kept out on purpose, and carries
    // what an SEO plugin writes on every page
    if (isVisitorUrl(finalUrlOf(context))) {
      return pass('crawl-schema-noindex-conflict', "A sign-in, account or basket page is noindexed by design; its markup does no harm", {
        isNoindexed: true,
        schemaTypes,
        richResultTypes,
      });
    }

    // Conflict detected: rich schema on noindexed page
    return fail(
      'crawl-schema-noindex-conflict',
      `Page has ${counted(richResultTypes.length, 'rich result schema type')} but is blocked from indexing`,
      {
        isNoindexed: true,
        schemaTypes,
        richResultTypes,
        impact: 'Search engines cannot display rich results for noindexed pages',
        recommendation: 'First check whether the noindex is meant. If the page should be found in search, remove it; if not, nothing is lost and the markup may stay or go',
      }
    );
  },
});
