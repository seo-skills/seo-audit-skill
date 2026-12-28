import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail } from '../define-rule.js';
import { bodyTextWithout } from '../content/utils/text-extractor.js';
import { agree, counted } from '../count.js';
import { ORG_TYPES } from '../schema/organization.js';

/**
 * Extracts the title and the visible text of the page, stripping scripts,
 * styles, and excess whitespace for comparison purposes.
 */
function getVisibleText($: AuditContext['$']): string {
  return `${$('head > title').first().text()} ${bodyTextWithout($, 'script, style, noscript')}`.replace(/\s+/g, ' ').trim().toLowerCase();
}

/**
 * Checks whether a target string (or a meaningful substring of it)
 * appears in the source text. Uses a normalized, case-insensitive
 * comparison and allows partial matches for long strings.
 */
function textAppearsIn(target: string, source: string): boolean {
  if (!target || !source) return false;

  const normalizedTarget = target.replace(/\s+/g, ' ').trim().toLowerCase();
  if (normalizedTarget.length === 0) return false;

  // Direct inclusion check
  if (source.includes(normalizedTarget)) return true;

  // For longer strings, check if a significant portion appears
  // (at least first 40 characters or the whole string if shorter)
  if (normalizedTarget.length > 40) {
    const prefix = normalizedTarget.substring(0, 40);
    if (source.includes(prefix)) return true;
  }

  // Check if individual significant words overlap
  // (useful for slight rewordings between schema and visible text)
  const targetWords = normalizedTarget
    .split(/\s+/)
    .filter((w) => w.length > 3);
  if (targetWords.length === 0) return false;

  const matchedWords = targetWords.filter((w) => source.includes(w));
  const matchRatio = matchedWords.length / targetWords.length;

  // At least 60% of significant words must appear
  return matchRatio >= 0.6;
}

/**
 * Safely extracts a string value from a JSON-LD field that might be
 * a string, an object with a name property, or an array.
 */
function extractStringValue(value: unknown): string | null {
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && value.length > 0) {
    return extractStringValue(value[0]);
  }
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (typeof obj.name === 'string') return obj.name;
    if (typeof obj['@value'] === 'string') return obj['@value'];
  }
  return null;
}

const typesOf = (node: Record<string, unknown>): string[] =>
  (Array.isArray(node['@type']) ? node['@type'] : [node['@type']]).filter((type): type is string => typeof type === 'string');

/**
 * Nodes that name something else than the page: the site, an organization such
 * as its parent company, a video it embeds. Their name is no headline of the
 * page, and their description is not the page's.
 */
const ANOTHER_ENTITY = new Set([...ORG_TYPES, 'WebSite', 'VideoObject']);

/** The `@id`s that another node names as its author */
function authorIds(schemas: Array<Record<string, unknown>>): Set<string> {
  const ids = new Set<string>();
  for (const schema of schemas) {
    for (const author of [schema.author].flat()) {
      const id = (author as Record<string, unknown> | null | undefined)?.['@id'];
      if (typeof id === 'string') ids.add(id);
    }
  }
  return ids;
}

interface DriftCheck {
  field: string;
  schemaValue: string;
  foundOnPage: boolean;
}

/**
 * Rule: Schema Drift Detection
 *
 * Compares JSON-LD structured data against visible page content to
 * detect inconsistencies. When schema markup claims content that
 * doesn't appear on the page, search engines may treat it as
 * misleading, and AI systems may generate inaccurate citations.
 *
 * Checks:
 * - name/headline in schema vs. visible text, but for the nodes of `ANOTHER_ENTITY`
 * - description in schema vs. meta description or body text
 * - author.name in schema vs. visible text
 *
 * Scoring:
 * - No JSON-LD found: pass (nothing to check)
 * - All checked fields consistent: pass
 * - Some fields don't match: warn
 * - name/headline not found on page at all: fail
 */
export const schemaDriftRule = defineRule({
  id: 'geo-schema-drift',
  name: 'Schema Content Drift',
  description:
    'Compares JSON-LD structured data against visible page content for consistency',
  category: 'geo',
  weight: 15,
  run: (context: AuditContext) => {
    const { $ } = context;

    // Extract all JSON-LD blocks
    const jsonLdScripts = $('script[type="application/ld+json"]');

    if (jsonLdScripts.length === 0) {
      return pass('geo-schema-drift', 'No JSON-LD structured data to check', {
        jsonLdCount: 0,
      });
    }

    const schemas: Array<Record<string, unknown>> = [];

    jsonLdScripts.each((_, el) => {
      const raw = $(el).html();
      if (!raw) return;
      try {
        // A top-level array lists its nodes the way @graph does
        for (const node of [JSON.parse(raw)].flat()) {
          const listed = Array.isArray(node?.['@graph']) ? node['@graph'] : [node];
          for (const item of listed) {
            if (item && typeof item === 'object') schemas.push(item as Record<string, unknown>);
          }
        }
      } catch {
        // Invalid JSON-LD is handled by the schema-valid rule
      }
    });

    if (schemas.length === 0) {
      return pass('geo-schema-drift', 'No parseable JSON-LD structured data found', {
        jsonLdCount: jsonLdScripts.length,
        parsedSchemas: 0,
      });
    }

    const visibleText = getVisibleText($);
    const metaDescription = (
      $('meta[name="description" i]').attr('content') || ''
    ).toLowerCase();

    const checks: DriftCheck[] = [];
    let hasNameDrift = false;
    const authors = authorIds(schemas);

    for (const schema of schemas) {
      const types = typesOf(schema);
      // The writer of the page, in a node of their own: an author not shown, not a headline
      const isAuthor = types.includes('Person') && typeof schema['@id'] === 'string' && authors.has(schema['@id']);
      const ofAnother = types.some((type) => ANOTHER_ENTITY.has(type));
      // Check name / headline
      const nameValue = ofAnother
        ? null
        : extractStringValue(schema.name) || extractStringValue(schema.headline);

      if (nameValue) {
        const found = textAppearsIn(nameValue, visibleText);
        checks.push({
          field: isAuthor ? 'author.name' : 'name/headline',
          schemaValue: nameValue.substring(0, 100),
          foundOnPage: found,
        });
        if (!found && !isAuthor) {
          hasNameDrift = true;
        }
      }

      // Check description
      const descValue = ofAnother || types.includes('Person') ? null : extractStringValue(schema.description);
      if (descValue) {
        // Check against both visible text and meta description
        const foundInBody = textAppearsIn(descValue, visibleText);
        const foundInMeta = textAppearsIn(descValue, metaDescription);
        checks.push({
          field: 'description',
          schemaValue: descValue.substring(0, 100),
          foundOnPage: foundInBody || foundInMeta,
        });
      }

      // Check author name
      const authorValue = extractStringValue(schema.author);
      if (authorValue) {
        const found = textAppearsIn(authorValue, visibleText);
        checks.push({
          field: 'author.name',
          schemaValue: authorValue.substring(0, 100),
          foundOnPage: found,
        });
      }
    }

    if (checks.length === 0) {
      return pass(
        'geo-schema-drift',
        'The JSON-LD gives no name, description or author of the page itself to verify',
        {
          jsonLdCount: jsonLdScripts.length,
          parsedSchemas: schemas.length,
          checksPerformed: 0,
        }
      );
    }

    const driftChecks = checks.filter((c) => !c.foundOnPage);
    const consistentChecks = checks.filter((c) => c.foundOnPage);

    const details: Record<string, unknown> = {
      jsonLdCount: jsonLdScripts.length,
      parsedSchemas: schemas.length,
      totalChecks: checks.length,
      consistentFields: consistentChecks.map((c) => c.field),
      driftFields: driftChecks.map((c) => ({
        field: c.field,
        schemaValue: c.schemaValue,
      })),
    };

    if (driftChecks.length === 0) {
      return pass(
        'geo-schema-drift',
        `Schema data is consistent with visible content (${counted(checks.length, 'field')} verified)`,
        details
      );
    }

    if (hasNameDrift) {
      return fail(
        'geo-schema-drift',
        `Schema name/headline not found in visible page content`,
        {
          ...details,
          recommendation:
            'Ensure the name or headline in your JSON-LD matches text that actually appears on the page',
        }
      );
    }

    return warn(
      'geo-schema-drift',
      `${counted(driftChecks.length, 'schema field')} ${agree(driftChecks.length, 'does', 'do')} not match visible content: ${driftChecks.map((c) => c.field).join(', ')}`,
      {
        ...details,
        recommendation:
          'Keep JSON-LD structured data consistent with visible page content to avoid misleading AI systems',
      }
    );
  },
});
