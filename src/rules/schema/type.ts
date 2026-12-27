import type { AuditContext } from '../../types.js';
import { countedUnder, defineRule, pass, warn, fail, notMeasured } from '../define-rule.js';
import { agree, counted, every } from '../count.js';

/**
 * Common schema.org types that are SEO-relevant
 */
const COMMON_SCHEMA_TYPES = [
  'Article',
  'NewsArticle',
  'BlogPosting',
  'Product',
  'Organization',
  'Person',
  'LocalBusiness',
  'WebPage',
  'WebSite',
  'BreadcrumbList',
  'FAQPage',
  'HowTo',
  'Recipe',
  'Event',
  'Review',
  'VideoObject',
  'ImageObject',
  'Course',
  'Book',
  'SoftwareApplication',
  'JobPosting',
];

/**
 * Extracts @type from JSON-LD object (handles nested @graph)
 */
function extractTypes(data: unknown): string[] {
  // A top-level array lists its nodes the way @graph does
  if (Array.isArray(data)) return data.flatMap((item) => extractTypes(item));

  const types: string[] = [];

  if (!data || typeof data !== 'object') {
    return types;
  }

  const obj = data as Record<string, unknown>;

  // Check direct @type
  if (obj['@type']) {
    if (Array.isArray(obj['@type'])) {
      types.push(...(obj['@type'] as string[]));
    } else if (typeof obj['@type'] === 'string') {
      types.push(obj['@type']);
    }
  }

  // Check @graph array (common in WordPress and other CMSes)
  if (Array.isArray(obj['@graph'])) {
    for (const item of obj['@graph']) {
      types.push(...extractTypes(item));
    }
  }

  return types;
}

/**
 * Rule: Check @type field present in JSON-LD
 */
export const structuredDataTypeRule = defineRule({
  id: 'schema-type',
  name: 'Structured Data Type Present',
  description:
    'Checks that JSON-LD structured data includes the required @type field',
  category: 'schema',
  weight: 25,
  run: async (context: AuditContext) => {
    const { $ } = context;

    const jsonLdScripts = $('script[type="application/ld+json"]');

    if (jsonLdScripts.length === 0) {
      // Absence is schema-present's finding; grading it again here would
      // penalise the same gap a second time.
      return notMeasured(
        'schema-type',
        'No JSON-LD to check (schema-present reports its absence)',
        { found: false },
        'not-applicable'
      );
    }

    const allTypes: string[] = [];
    let scriptsWithType = 0;
    let scriptsWithoutType = 0;
    let parseErrors = 0;

    jsonLdScripts.each((index, element) => {
      const rawContent = $(element).html() || '';
      const trimmedContent = rawContent.trim();

      if (!trimmedContent) {
        parseErrors++;
        return;
      }

      try {
        const parsed = JSON.parse(trimmedContent);
        const types = extractTypes(parsed);

        if (types.length > 0) {
          allTypes.push(...types);
          scriptsWithType++;
        } else {
          scriptsWithoutType++;
        }
      } catch {
        parseErrors++;
      }
    });

    // Identify known schema.org types
    const recognizedTypes = allTypes.filter((t) =>
      COMMON_SCHEMA_TYPES.includes(t)
    );
    const uniqueTypes = [...new Set(allTypes)];

    if (scriptsWithType === 0 && parseErrors === 0) {
      return fail(
        'schema-type',
        'No JSON-LD scripts contain a @type field',
        {
          totalScripts: jsonLdScripts.length,
          scriptsWithType: 0,
          scriptsWithoutType,
          parseErrors,
        }
      );
    }

    // What does not parse has no type to read, and that is schema-valid's finding
    if (parseErrors > 0 && scriptsWithoutType === 0) {
      return countedUnder('schema-type', 'schema-valid', `${parseErrors} of ${counted(jsonLdScripts.length, 'JSON-LD script')} could not be parsed`, {
        totalScripts: jsonLdScripts.length,
        scriptsWithType,
        scriptsWithoutType,
        parseErrors,
        types: uniqueTypes,
      });
    }

    if (scriptsWithType === 0 && parseErrors > 0) {
      return fail(
        'schema-type',
        'Could not check @type - all JSON-LD scripts have parse errors',
        {
          totalScripts: jsonLdScripts.length,
          scriptsWithType: 0,
          scriptsWithoutType,
          parseErrors,
        }
      );
    }

    if (scriptsWithoutType > 0 || parseErrors > 0) {
      return warn(
        'schema-type',
        `${scriptsWithType} of ${counted(jsonLdScripts.length, 'JSON-LD script')} ${agree(scriptsWithType, 'has', 'have')} @type, found: ${uniqueTypes.join(', ')}`,
        {
          totalScripts: jsonLdScripts.length,
          scriptsWithType,
          scriptsWithoutType,
          parseErrors,
          types: uniqueTypes,
          recognizedTypes,
        }
      );
    }

    return pass(
      'schema-type',
      `${every(scriptsWithType, 'JSON-LD script')} ${scriptsWithType === 1 ? 'has' : 'have'} @type: ${uniqueTypes.join(', ')}`,
      {
        totalScripts: jsonLdScripts.length,
        scriptsWithType,
        types: uniqueTypes,
        recognizedTypes,
      }
    );
  },
});
