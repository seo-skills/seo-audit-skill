import type { CheerioAPI } from 'cheerio';
import type { AuditContext, SchemaNodeSummary } from '../../types.js';
import { baseUrlOf } from '../../crawler/url-filter.js';
import { oncePerDocument } from '../../pages/page-document.js';
import { markupItems, type TypedItem } from './markup-items.js';

export type { TypedItem } from './markup-items.js';

/**
 * Extract all JSON-LD scripts from page
 * Parses each script and returns valid JSON objects
 * Skips empty or invalid JSON scripts
 */
export function extractJsonLdScripts($: CheerioAPI): unknown[] {
  const results: unknown[] = [];
  const jsonLdScripts = $('script[type="application/ld+json"]');

  jsonLdScripts.each((_, element) => {
    const rawContent = $(element).html() || '';
    const trimmedContent = rawContent.trim();

    if (!trimmedContent) {
      return;
    }

    try {
      const parsed = JSON.parse(trimmedContent);
      results.push(parsed);
    } catch {
      // Skip invalid JSON - handled by valid.ts rule
    }
  });

  return results;
}

/**
 * Extract all items with @type from JSON-LD data
 * Handles @graph arrays and nested objects recursively
 */
export function extractTypedItems(data: unknown, within?: TypedItem['within']): TypedItem[] {
  const items: TypedItem[] = [];

  if (!data || typeof data !== 'object') {
    return items;
  }

  // Handle arrays (including top-level arrays)
  if (Array.isArray(data)) {
    for (const item of data) {
      items.push(...extractTypedItems(item, within));
    }
    return items;
  }

  const obj = data as Record<string, unknown>;

  // Check @graph array (common in WordPress and other CMSes)
  if (Array.isArray(obj['@graph'])) {
    for (const graphItem of obj['@graph']) {
      items.push(...extractTypedItems(graphItem));
    }
  }

  // Check direct @type
  if (obj['@type']) {
    const types = Array.isArray(obj['@type'])
      ? (obj['@type'] as string[])
      : [obj['@type'] as string];

    const fields = Object.keys(obj).filter((k) => !k.startsWith('@'));

    for (const type of types) {
      items.push({
        type,
        data: obj,
        fields,
        ...(within && { within }),
      });
    }
  }

  // Recursively check nested objects (but not @graph which we already handled)
  for (const [key, value] of Object.entries(obj)) {
    if (key === '@graph') continue;
    if (value && typeof value === 'object') {
      items.push(...extractTypedItems(value, { key, data: obj }));
    }
  }

  return items;
}

/** Every JSON-LD node of the page that says something about its `@id`, at any depth; the fullest one of each */
const nodesById = oncePerDocument(($: CheerioAPI): ReadonlyMap<string, Record<string, unknown>> => {
  const nodes = new Map<string, Record<string, unknown>>();
  const visit = (value: unknown): void => {
    if (!value || typeof value !== 'object') return;
    if (!Array.isArray(value)) {
      const node = value as Record<string, unknown>;
      const id = node['@id'];
      if (typeof id === 'string' && Object.keys(node).length > Object.keys(nodes.get(id) ?? { '@id': id }).length) nodes.set(id, node);
    }
    for (const inner of Object.values(value)) visit(inner);
  };
  for (const script of extractJsonLdScripts($)) visit(script);
  return nodes;
});

/**
 * All the page says of the node with an item's `@id`. JSON-LD may describe one
 * thing in several places: a plugin names the organization, a second script
 * adds its `sameAs` under the same `@id`. What the item says itself goes first.
 */
export function wholeNode($: CheerioAPI, item: TypedItem): TypedItem {
  const id = item.data['@id'];
  const rest = typeof id === 'string' ? mergedById($).get(id) : undefined;
  if (!rest) return item;
  const data = { ...item.data };
  for (const [key, value] of Object.entries(rest)) if (!hasField(item, key)) data[key] = value;
  return { ...item, data, fields: Object.keys(data).filter((key) => !key.startsWith('@')) };
}

/** The fields given under each `@id`, wherever on the page; the first value of each that is not empty */
const mergedById = oncePerDocument(($: CheerioAPI): ReadonlyMap<string, Record<string, unknown>> => {
  const nodes = new Map<string, Record<string, unknown>>();
  for (const item of extractJsonLdScripts($).flatMap((script) => extractTypedItems(script))) {
    const id = item.data['@id'];
    if (typeof id !== 'string') continue;
    const known = nodes.get(id) ?? {};
    for (const key of Object.keys(item.data)) if (!(key in known) && hasField(item, key)) known[key] = item.data[key];
    nodes.set(id, known);
  }
  return nodes;
});

/**
 * What the page says of the thing a JSON-LD value stands for. `"author":
 * {"@id": "#ada"}` only points at the node that names Ada, elsewhere in the
 * page's JSON-LD; fields written beside the `@id` go before that node's.
 * An `@id` the page declares nowhere leaves the value as it is.
 */
export function resolveNode($: CheerioAPI, value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const node = value as Record<string, unknown>;
  const declared = typeof node['@id'] === 'string' ? nodesById($).get(node['@id']) : undefined;
  return declared ? { ...declared, ...node } : node;
}

/**
 * Find all items of a specific type (or types) on a page: in its JSON-LD, or
 * when that has none, in its microdata and RDFa. JSON-LD speaks first because
 * a theme's half-filled microdata often stands beside a plugin's full JSON-LD.
 */
export function findItemsByType(context: MarkupPage, targetTypes: string | string[]): TypedItem[] {
  const inJsonLd = findJsonLdItemsByType(context.$, targetTypes);
  if (inJsonLd.length > 0) return inJsonLd;
  const targets = [targetTypes].flat();
  return markupItems(context.$, baseUrlOf(context)).filter((item) => targets.includes(item.type));
}

/** The same, from JSON-LD scripts alone */
export function findJsonLdItemsByType($: CheerioAPI, targetTypes: string | string[]): TypedItem[] {
  const targets = Array.isArray(targetTypes) ? targetTypes : [targetTypes];
  const allItems: TypedItem[] = [];

  const scripts = extractJsonLdScripts($);
  for (const script of scripts) {
    allItems.push(...extractTypedItems(script));
  }

  return allItems.filter((item) => targets.includes(item.type));
}

/**
 * Check if a field exists and is not empty
 * Handles null, undefined, empty string, and empty arrays
 */
export function hasField(item: TypedItem, field: string): boolean {
  return isFilled(item.data[field]);
}

/** Whether a value is there and not empty */
export function isFilled(value: unknown): boolean {
  if (value === null || value === undefined) {
    return false;
  }

  if (typeof value === 'string') {
    return value.trim().length > 0;
  }

  if (Array.isArray(value)) {
    return value.length > 0;
  }

  // Objects and other truthy values
  return true;
}

/**
 * Whether an item only points at a node declared elsewhere: `{"@type":
 * "Organization", "@id": "https://example.com/#org"}`. It has no fields of its
 * own to judge; schema-entity-dangling reports an @id nothing declares.
 */
export function isReference(item: TypedItem): boolean {
  return item.fields.length === 0 && typeof item.data['@id'] === 'string';
}

/** Properties of a person that name an organization that person belongs to */
const AFFILIATION = new Set(['worksFor', 'alumniOf', 'affiliation', 'memberOf']);

/** Whether an organization is somebody's employer, school or club: another entity than the site's own */
export function isAffiliation(item: TypedItem): boolean {
  return item.within !== undefined && AFFILIATION.has(item.within.key) && [item.within.data['@type']].flat().includes('Person');
}

/**
 * Get missing fields from a required list
 * Returns field names that fail the hasField check
 */
export function getMissingFields(item: TypedItem, required: string[]): string[] {
  return required.filter((field) => !hasField(item, field));
}

/**
 * A date whose year, month and day are written as ISO 8601 writes them, in part
 * or in full. What follows the day is not judged: a space before the time is
 * common, and leaves no doubt about the date.
 */
const ISO_DATE = /^\d{4}(-\d{2}(-\d{2}(?!\d).*)?)?$|^\d{8}(T.*)?$/;

/** A script that looks the page's JSON-LD up, as one that rewrites its dates does. A framework's copy of the page data does not */
const FINDS_JSON_LD = /script\[type|getElementsByTagName\(\s*["'`]script/;

function rewritesDates($: CheerioAPI): boolean {
  return $('script:not([src]):not([type="application/ld+json"])')
    .toArray()
    .some((el) => {
      const code = $(el).text();
      return code.includes('application/ld+json') && /datePublished|dateModified/.test(code) && FINDS_JSON_LD.test(code);
    });
}

/** A document of the page, as served or as rendered, and the addresses it is read with */
export type MarkupPage = Pick<AuditContext, '$' | 'url' | 'finalUrl' | 'baseUrl'>;

/**
 * Dates written another way than ISO 8601, which Google asks for: 06/07/2026
 * is a day in June or in July. One problem a field, which names the first such value. The rendered
 * page's dates count where there is one; without it, a page whose own script
 * may rewrite them is not judged.
 *
 * @param find - The items to judge, in the document it is given
 */
export function dateProblems(context: AuditContext, fields: string[], find: (page: MarkupPage) => TypedItem[]): string[] {
  const { rendered$ } = context;
  const inRendered = rendered$ ? find({ ...addressesOfPage(context), $: rendered$ }) : [];
  if (!rendered$ && rewritesDates(context.$)) return [];
  const items = inRendered.length > 0 ? inRendered : find(context);
  return fields.flatMap((field) => {
    const wrong = items.map((item) => item.data[field]).find((value) => typeof value === 'string' && value.trim() !== '' && !ISO_DATE.test(value.trim()));
    return wrong === undefined ? [] : [`${field} “${String(wrong).trim().slice(0, 40)}” should be ISO 8601 (YYYY-MM-DD)`];
  });
}

function addressesOfPage({ url, finalUrl, baseUrl }: AuditContext): Omit<MarkupPage, '$'> {
  return { url, ...(finalUrl !== undefined && { finalUrl }), ...(baseUrl !== undefined && { baseUrl }) };
}

/** Properties whose value stands for a node or a page described elsewhere */
export const REF_KEYS = ['publisher', 'author', 'isPartOf', 'mainEntityOfPage', 'about', 'brand', 'provider'];
const NODE_CAP = 40;

function textValue(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return undefined;
}

function idFrom(value: unknown): string | undefined {
  const direct = textValue(value);
  if (direct && (typeof value !== 'object' || value === null)) return direct;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  return textValue((value as Record<string, unknown>)['@id']);
}

function addressOf(value: unknown): string | undefined {
  const direct = textValue(value);
  if (direct) return direct;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const parts = ['streetAddress', 'addressLocality', 'addressRegion', 'postalCode', 'addressCountry']
    .map((key) => {
      const part = record[key];
      return textValue(part) ?? (
        part && typeof part === 'object' && !Array.isArray(part)
          ? textValue((part as Record<string, unknown>).name)
          : undefined
      );
    })
    .filter((part): part is string => Boolean(part));
  return parts.length > 0 ? parts.join(', ') : undefined;
}

function refsFrom(data: Record<string, unknown>): string[] {
  const refs: string[] = [];
  for (const key of REF_KEYS) {
    const value = data[key];
    const items = Array.isArray(value) ? value : [value];
    for (const item of items) {
      const id = idFrom(item);
      if (id) refs.push(id);
    }
  }
  return refs;
}

/**
 * Reduce a page's JSON-LD to the identity fields a crawl can keep without
 * the HTML. Invalid scripts are skipped, the same way schema-valid reports them.
 *
 * @param $ - Parsed page
 * @returns Up to 40 typed nodes
 */
export function summarizeSchemaNodes($: CheerioAPI): SchemaNodeSummary[] {
  const nodes: SchemaNodeSummary[] = [];
  const seen = new Set<string>();

  for (const script of extractJsonLdScripts($)) {
    // One item per type: a node with several types is still one node, and split
    // up it would look like two that disagree on what they are
    const typesOf = new Map<Record<string, unknown>, string[]>();
    const items = extractTypedItems(script);
    for (const item of items) typesOf.set(item.data, [...(typesOf.get(item.data) ?? []), item.type]);

    for (const item of items) {
      const types = typesOf.get(item.data)!;
      if (item.type !== types[0]) continue;
      const id = textValue(item.data['@id']);
      const name = textValue(item.data.name);
      const key = `${id ?? ''}|${types.join('+')}|${name ?? ''}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const node: SchemaNodeSummary = {
        types,
        refs: refsFrom(item.data),
      };
      if (id) node.id = id;
      if (name) node.name = name;
      const logo = textValue(item.data.logo) ?? textValue(
        item.data.logo && typeof item.data.logo === 'object' && !Array.isArray(item.data.logo)
          ? (item.data.logo as Record<string, unknown>).url
          : undefined
      );
      if (logo) node.logo = logo;
      const telephone = textValue(item.data.telephone);
      if (telephone) node.telephone = telephone;
      const address = addressOf(item.data.address);
      if (address) node.address = address;

      nodes.push(node);
      if (nodes.length >= NODE_CAP) return nodes;
    }
  }

  return nodes;
}
