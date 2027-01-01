import { load } from 'cheerio';
import type { AuditContext } from '../../types.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { defineRule, pass, warn, fail } from '../define-rule.js';
import { bodyTextWithout } from '../content/utils/text-extractor.js';
import { agree, counted } from '../count.js';
import { ORG_TYPES } from '../schema/organization.js';

/** Text as both sides are compared: written characters for `&#8217;`, one kind of letter for "İ" and "i", no punctuation */
function comparable(text: string): string {
  const written = /&[#\w]+;|<\w/.test(text) ? load(text, null, false).text() : text;
  return written
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/ı/g, 'i')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** The title and the visible text of the page, without scripts and styles */
function getVisibleText($: AuditContext['$']): string {
  return comparable(`${$('head > title').first().text()} ${bodyTextWithout($, 'script, style, noscript')}`.replace(/&/g, '&amp;').replace(/</g, '&lt;'));
}

/**
 * Whether a text stands on the page, as a whole, by its beginning or by most
 * of its words.
 *
 * @param source - The page's text, by `comparable`
 */
function textAppearsIn(target: string, source: string): boolean {
  const normalizedTarget = comparable(target);
  if (normalizedTarget === '' || source === '') return false;

  // A template may drop the space between two elements, and a feed the one after a comma
  const holds = (part: string): boolean => source.includes(part) || (part.length > 10 && source.replaceAll(' ', '').includes(part.replaceAll(' ', '')));
  if (holds(normalizedTarget)) return true;

  // For longer strings, the first 40 characters are enough
  if (normalizedTarget.length > 40 && holds(normalizedTarget.substring(0, 40))) return true;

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
  if (typeof value === 'string') return value.trim() || null;
  if (Array.isArray(value) && value.length > 0) {
    return extractStringValue(value[0]);
  }
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    return extractStringValue(obj.name) ?? extractStringValue(obj['@value']);
  }
  return null;
}

const typesOf = (node: Record<string, unknown>): string[] =>
  (Array.isArray(node['@type']) ? node['@type'] : [node['@type']]).filter((type): type is string => typeof type === 'string');

/**
 * Nodes that name something else than the page: the site, an organization such
 * as its parent company, a video it embeds, its breadcrumbs, menu or list. Their
 * name is no headline of the page, their description is not the page's, and
 * neither is a video's author.
 */
const ANOTHER_ENTITY = new Set([...ORG_TYPES, 'WebSite', 'VideoObject', 'BreadcrumbList', 'ItemList', 'SiteNavigationElement']);

/** What a page has one of, for itself: markup copied from a translation still speaks for the page it stands on */
const THE_PAGE = /(?:Article|Posting|Page|Product|Recipe)$/;

/** Which page a node says by its address it is about; null when it gives none, or a name made from the site's */
function pageOf(node: Record<string, unknown>, context: AuditContext): 'this' | 'another' | null {
  const pathOf = (address: string): string | null => {
    try {
      const { host, pathname, hash } = new URL(address, finalUrlOf(context));
      // `https://example.com/#product` is no link to the homepage
      return hash !== '' && pathname === '/' ? null : `${host.replace(/^www\./, '')}${decodeURIComponent(pathname).replace(/\/+$/, '')}`.toLowerCase();
    } catch {
      return null;
    }
  };
  const canonical = context.$('link[rel="canonical" i]').attr('href');
  const own = [finalUrlOf(context), context.url, ...(canonical ? [canonical] : [])].map(pathOf);
  const named = [node.url, node['@id']]
    .filter((value): value is string => typeof value === 'string' && /^(?:https?:\/)?\//.test(value))
    .map(pathOf)
    .filter((path) => path !== null);
  if (named.length === 0) return null;
  return named.some((path) => own.includes(path)) ? 'this' : 'another';
}

/** Whether a node describes another page: a product in a list, the parent of an article, a person with a page of their own */
function isOfAnotherPage(schema: Record<string, unknown>, schemas: Array<Record<string, unknown>>, context: AuditContext): boolean {
  if (pageOf(schema, context) !== 'another') return false;
  const own = typesOf(schema).filter((type) => THE_PAGE.test(type));
  if (own.length === 0) return true;
  return schemas.some((other) => other !== schema && (pageOf(other, context) === 'this' || typesOf(other).some((type) => own.includes(type))) && typesOf(other).some((type) => THE_PAGE.test(type)));
}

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
    const metaDescription = comparable($('meta[name="description" i]').attr('content') || '');

    const checks: DriftCheck[] = [];
    // The writer stands in a node of their own and in the article's `author`: one name to correct, not two
    const check = (field: string, value: string, foundOnPage: boolean): void => {
      const schemaValue = value.substring(0, 100);
      if (!checks.some((known) => known.field === field && known.schemaValue === schemaValue)) checks.push({ field, schemaValue, foundOnPage });
    };
    let hasNameDrift = false;
    const authors = authorIds(schemas);

    for (const schema of schemas) {
      const types = typesOf(schema);
      // The writer of the page, in a node of their own: an author not shown, not a headline
      const isAuthor = types.includes('Person') && typeof schema['@id'] === 'string' && authors.has(schema['@id']);
      const ofAnother = !isAuthor && (types.some((type) => ANOTHER_ENTITY.has(type)) || isOfAnotherPage(schema, schemas, context));
      // Check name / headline
      const nameValue = ofAnother
        ? null
        : extractStringValue(schema.name) || extractStringValue(schema.headline);

      if (nameValue) {
        const found = textAppearsIn(nameValue, visibleText);
        check(isAuthor ? 'author.name' : 'name/headline', nameValue, found);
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
        check('description', descValue, foundInBody || foundInMeta);
      }

      // Check author name
      const authorValue = ofAnother ? null : extractStringValue(schema.author);
      if (authorValue) {
        check('author.name', authorValue, textAppearsIn(authorValue, visibleText));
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
      `${counted(driftChecks.length, 'schema field')} ${agree(driftChecks.length, 'says', 'say')} what the page does not show in these words: ${driftChecks.map((c) => c.field).join(', ')}`,
      {
        ...details,
        recommendation:
          'Compare each value with the page. Where it says something the page does not, correct it or show it on the page; the same thing in other words is no contradiction',
      }
    );
  },
});
