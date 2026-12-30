import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail, notMeasured } from '../define-rule.js';
import { agree, counted, every } from '../count.js';

interface TypeFields {
  required: string[];
  /** Google asks for one of these, whichever it is */
  oneOf?: string[];
  recommended: string[];
}

/**
 * An app, as Google's software app page has it: name, offers, and one of
 * aggregateRating or review. The price inside offers is not judged here.
 */
const APP_FIELDS: TypeFields = {
  required: ['name', 'offers'],
  oneOf: ['aggregateRating', 'review'],
  recommended: ['operatingSystem', 'applicationCategory'],
};

/** The types that page names; a node with several of them is one app */
const APP_TYPES = ['SoftwareApplication', 'WebApplication', 'MobileApplication'];

/**
 * Required and recommended fields of the types that have no rule of their own
 * (Google Search Central, the structured data page of each feature)
 */
const TYPE_REQUIRED_FIELDS: Record<string, TypeFields> = {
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
  ...Object.fromEntries(APP_TYPES.map((type) => [type, APP_FIELDS])),
};

const RATING_ADVICE =
  'Google shows an app as a rich result only with a rating or a review. Add aggregateRating or review only for real ones that visitors can see on this page. With none, leave it out: never invent a rating.';

/**
 * Interface for tracking field validation results
 */
interface FieldValidation {
  type: string;
  missingRequired: string[];
  /** The fields of which one is asked for, when none is there */
  missingOneOf: string[];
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

const nameOf = (node: Record<string, unknown>): string => String(node.name ?? node.headline ?? '').trim().toLowerCase();

/**
 * What a page is `about` is often somebody else's: a guide to a plugin names
 * the app it works with, and has no price or rating of it to give. It is the
 * page's own to describe when the two have one name.
 */
function isOnlySubject(key: string, value: unknown, page: Record<string, unknown>): boolean {
  return key === 'about' && !!value && typeof value === 'object' && nameOf(value as Record<string, unknown>) !== nameOf(page);
}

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

    const app = types.find((type) => APP_TYPES.includes(type));
    for (const type of types) {
      if (APP_TYPES.includes(type) && type !== app) continue;
      items.push({ type, fields });
    }
  }

  for (const [key, value] of Object.entries(obj)) {
    if (key.startsWith('@') || REFERENCING_KEYS.has(key)) continue;
    items.push(...extractTypedItems([value].flat().filter((entry) => !isOnlySubject(key, entry, obj)), true));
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

    jsonLdScripts.each((_, element) => {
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
          const { oneOf = [] } = typeSpec;
          const missingOneOf = oneOf.some((field) => item.fields.includes(field)) ? [] : oneOf;
          const missingRecommended = typeSpec.recommended.filter(
            (field) => !item.fields.includes(field)
          );

          totalMissingRequired += missingRequired.length;
          totalMissingRecommended += missingRecommended.length;

          validations.push({
            type: item.type,
            missingRequired,
            missingOneOf,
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

    const incomplete = validations.filter((v) => v.missingRequired.length + v.missingOneOf.length > 0);

    if (incomplete.length > 0) {
      const issues = incomplete.map((v) => {
        const oneOf = v.missingOneOf.length > 0 ? `one of ${v.missingOneOf.join(' or ')}` : '';
        return `${v.type}: missing ${[v.missingRequired.join(', '), oneOf].filter(Boolean).join(', and ')}`;
      });
      const isRatingOnly = totalMissingRequired === 0;
      const wantsRating = incomplete.some((v) => v.missingOneOf.length > 0);
      // An app nobody has rated yet has nothing to add, so that gap alone is no failure
      const types = [...new Set(incomplete.map((v) => v.type))];
      const report = isRatingOnly ? warn : fail;

      return report(
        'schema-required-fields',
        isRatingOnly
          ? `${types.join(', ')} ${agree(types.length, 'has its', 'have their')} required fields, but ${agree(types.length, 'is', 'are')} not eligible for Google's rich result without a real rating or review (${[...new Set(incomplete.flatMap((v) => v.missingOneOf))].join(' or ')})`
          : `${counted(incomplete.length, 'type')} missing required fields${types.every((type) => APP_TYPES.includes(type)) ? " of Google's app rich result" : ''}: ${issues.join('; ')}`,
        {
          typesChecked,
          totalMissingRequired,
          totalMissingRecommended,
          validations: validations.map((v) => ({
            type: v.type,
            missingRequired: v.missingRequired,
            ...(v.missingOneOf.length > 0 && { missingOneOf: v.missingOneOf }),
            missingRecommended: v.missingRecommended,
          })),
          ...(wantsRating && { recommendation: RATING_ADVICE }),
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
