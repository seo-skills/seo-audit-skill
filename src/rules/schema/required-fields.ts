import type { AuditContext } from '../../types.js';
import { defineRule, pass, fail, notMeasured } from '../define-rule.js';
import { agree, counted, every } from '../count.js';

/**
 * Required and recommended fields of the types that have no rule of their own
 * (Google Search Central, the structured data page of each feature)
 */
const TYPE_REQUIRED_FIELDS: Record<string, { required: string[]; recommended: string[] }> = {
  Recipe: {
    required: ['name', 'image'],
    recommended: ['recipeIngredient', 'recipeInstructions', 'author', 'prepTime', 'cookTime', 'nutrition'],
  },
  Event: {
    required: ['name', 'startDate', 'location'],
    recommended: ['endDate', 'image', 'description', 'offers', 'performer'],
  },
  Course: {
    required: ['name', 'description'],
    recommended: ['provider'],
  },
  HowTo: {
    required: ['name', 'step'],
    recommended: ['image', 'totalTime', 'supply', 'tool'],
  },
  Person: {
    required: ['name'],
    recommended: ['image', 'jobTitle', 'sameAs', 'url'],
  },
  JobPosting: {
    required: ['title', 'description', 'datePosted', 'hiringOrganization'],
    recommended: ['validThrough', 'employmentType', 'jobLocation', 'baseSalary'],
  },
  SoftwareApplication: {
    required: ['name', 'offers'],
    recommended: ['aggregateRating', 'operatingSystem', 'applicationCategory'],
  },
  WebApplication: {
    required: ['name', 'offers'],
    recommended: ['aggregateRating', 'operatingSystem', 'applicationCategory'],
  },
};

/**
 * Interface for tracking field validation results
 */
interface FieldValidation {
  type: string;
  missingRequired: string[];
  missingRecommended: string[];
  presentFields: string[];
}

/** A nested node that only names a thing described elsewhere: `{"@type": "SoftwareApplication", "name": "X", "url": "…"}` */
const REFERENCE_FIELDS = new Set(['name', 'url', 'sameAs', 'logo', 'image']);

/**
 * Whether a nested node has nothing to require: it only points at its thing,
 * or it is a person, whose name the author and publisher rules read
 */
function isReference(node: Record<string, unknown>): boolean {
  return (
    [node['@type']].flat().includes('Person') ||
    Object.keys(node).every((field) => field.startsWith('@') || REFERENCE_FIELDS.has(field))
  );
}

/** What these hold is the subject of a review or a listing, which its own page describes */
const REFERENCING_KEYS = new Set(['itemReviewed', 'mentions', 'isPartOf', 'hasPart', 'isRelatedTo', 'isSimilarTo']);

/**
 * Extracts all items with @type from JSON-LD (handles @graph and nested nodes)
 */
function extractTypedItems(data: unknown, nested = false): Array<{ type: string; fields: string[] }> {
  // A top-level array lists its nodes the way @graph does
  if (Array.isArray(data)) return data.flatMap((item) => extractTypedItems(item, nested));

  const items: Array<{ type: string; fields: string[] }> = [];

  if (!data || typeof data !== 'object') {
    return items;
  }

  const obj = data as Record<string, unknown>;

  // Check direct @type
  if (obj['@type'] && !(nested && isReference(obj))) {
    const types = Array.isArray(obj['@type'])
      ? (obj['@type'] as string[])
      : [obj['@type'] as string];

    const fields = Object.keys(obj).filter((k) => !k.startsWith('@'));

    for (const type of types) {
      items.push({ type, fields });
    }
  }

  for (const [key, value] of Object.entries(obj)) {
    if (!key.startsWith('@') && !REFERENCING_KEYS.has(key)) items.push(...extractTypedItems(value, true));
  }

  // Check @graph array
  if (Array.isArray(obj['@graph'])) {
    for (const item of obj['@graph']) {
      items.push(...extractTypedItems(item));
    }
  }

  return items;
}

/**
 * Rule: Check common required fields based on type
 *
 * Covers the types with no rule of their own. Article, Product, Organization,
 * LocalBusiness, Review, VideoObject, BreadcrumbList, FAQPage and WebSite are
 * judged by theirs; judging them here too charged a missing field twice.
 */
export const structuredDataRequiredFieldsRule = defineRule({
  id: 'schema-required-fields',
  name: 'Structured Data Required Fields',
  description:
    'Checks that JSON-LD structured data includes required fields based on @type',
  category: 'schema',
  weight: 25,
  run: async (context: AuditContext) => {
    const { $ } = context;

    const jsonLdScripts = $('script[type="application/ld+json"]');

    if (jsonLdScripts.length === 0) {
      // Absence is schema-present's finding; grading it again here would
      // penalise the same gap a second time.
      return notMeasured(
        'schema-required-fields',
        'No JSON-LD to check (schema-present reports its absence)',
        { found: false },
        'not-applicable'
      );
    }

    const validations: FieldValidation[] = [];
    let totalMissingRequired = 0;
    let totalMissingRecommended = 0;
    let typesChecked = 0;
    let unknownTypes = 0;

    jsonLdScripts.each((index, element) => {
      const rawContent = $(element).html() || '';
      const trimmedContent = rawContent.trim();

      if (!trimmedContent) {
        return;
      }

      try {
        const parsed = JSON.parse(trimmedContent);
        const typedItems = extractTypedItems(parsed);

        for (const item of typedItems) {
          const typeSpec = TYPE_REQUIRED_FIELDS[item.type];

          if (!typeSpec) {
            unknownTypes++;
            continue;
          }

          typesChecked++;

          const missingRequired = typeSpec.required.filter(
            (field) => !item.fields.includes(field)
          );
          const missingRecommended = typeSpec.recommended.filter(
            (field) => !item.fields.includes(field)
          );

          totalMissingRequired += missingRequired.length;
          totalMissingRecommended += missingRecommended.length;

          validations.push({
            type: item.type,
            missingRequired,
            missingRecommended,
            presentFields: item.fields,
          });
        }
      } catch {
        // Skip parse errors - handled by valid.ts rule
      }
    });

    if (typesChecked === 0) {
      return notMeasured(
        'schema-required-fields',
        'No type on the page has required fields that this rule checks; Article, Product, Organization, FAQPage and the other common types have rules of their own',
        { typesChecked: 0, otherTypes: unknownTypes },
        'not-applicable'
      );
    }

    const typesWithMissingRequired = validations.filter(
      (v) => v.missingRequired.length > 0
    );

    if (typesWithMissingRequired.length > 0) {
      const issues = typesWithMissingRequired.map(
        (v) => `${v.type}: missing ${v.missingRequired.join(', ')}`
      );

      return fail(
        'schema-required-fields',
        `${counted(typesWithMissingRequired.length, 'type')} missing required fields: ${issues.join('; ')}`,
        {
          typesChecked,
          totalMissingRequired,
          totalMissingRecommended,
          validations: validations.map((v) => ({
            type: v.type,
            missingRequired: v.missingRequired,
            missingRecommended: v.missingRecommended,
          })),
        }
      );
    }

    return pass(
      'schema-required-fields',
      `${every(typesChecked, 'schema type')} ${agree(typesChecked, 'has', 'have')} required fields`,
      {
        typesChecked,
        totalMissingRequired: 0,
        // Optional by definition, so they are listed and cost nothing
        totalMissingRecommended,
        validations: validations.map((v) => ({
          type: v.type,
          missingRecommended: v.missingRecommended,
          presentFields: v.presentFields,
        })),
      }
    );
  },
});
