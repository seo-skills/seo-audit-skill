/**
 * Read a page's JSON-LD, microdata and RDFa into one kind of tree.
 *
 * JSON-LD names are resolved through `@context` as JSON-LD 1.1 does it, as far
 * as schema.org is concerned: a default vocabulary, prefixes, terms, lists and
 * nested contexts. A context at another address is not fetched, so what it
 * names is shown and not checked. A name of another vocabulary is no mistake.
 */
import type { CheerioAPI } from 'cheerio';
import { pageMarkup, type PageMarkup } from '../rules/schema/markup-items.js';
import { itemsIn, schemaTypes, type SchemaEntry, type SchemaField, type SchemaFormat, type SchemaIssue, type SchemaItem, type SchemaTerm, type SchemaValue } from './model.js';

/** Items read from one page: a listing marks up a few hundred, and a page made to be slow has millions */
export const MAX_ITEMS = 5000;
const MAX_DEPTH = 40;
/** Types named for one page */
const MAX_TYPES = 40;

/** `Product` of `https://schema.org/Product`; the sections of schema.org have hosts of their own (`pending.schema.org`) */
export function schemaOrgName(address: string): string | null {
  return /^https?:\/\/(?:[a-z-]+\.)?schema\.org\/([^/#?\s]+)\/?$/i.exec(address.trim())?.[1] ?? null;
}
const isSchemaOrg = (address: string): boolean => /^(?:https?:)?\/\/(?:[a-z-]+\.)?schema\.org(?:[/#].*)?$/i.test(address.trim());

interface Context {
  /** What a bare name belongs to */
  vocabulary: 'schema.org' | 'other';
  /** Names and prefixes the page defines: the address or keyword each stands for, null for one taken out */
  terms: ReadonlyMap<string, string | null>;
  /** Set where a context was named that is not known: anything may mean anything */
  unknown: boolean;
  problem: SchemaIssue | null;
}

const JSON_LD = 'https://www.w3.org/TR/json-ld11/#the-context';
const NO_CONTEXT: SchemaIssue = {
  source: 'schema.org',
  level: 'warning',
  code: 'no-context',
  message: 'No @context, so nothing says these names are schema.org\'s. Add "@context": "https://schema.org"',
  url: JSON_LD,
};
const BAD_CONTEXT: SchemaIssue = { ...NO_CONTEXT, message: 'The @context is not an address of schema.org. Write "https://schema.org"' };

/** Before any `@context`: read as schema.org, as the checks do, and said to lack one */
const NONE: Context = { vocabulary: 'schema.org', terms: new Map(), unknown: false, problem: NO_CONTEXT };
/** schema.org's own context names `type` and `id` for the keywords */
const SCHEMA_TERMS: ReadonlyMap<string, string> = new Map([['type', '@type'], ['id', '@id'], ['schema', 'https://schema.org/']]);

function enter(context: Context, value: unknown): Context {
  let { vocabulary, unknown, problem } = context;
  const terms = new Map(context.terms);
  const visit = (one: unknown): void => {
    if (Array.isArray(one)) return one.forEach(visit);
    if (one === null) {
      // JSON-LD: null takes away every definition so far
      terms.clear();
      [vocabulary, unknown] = ['other', false];
    } else if (typeof one === 'string') {
      if (isSchemaOrg(one) || /^(?:www\.)?schema\.org\/?$/i.test(one.trim())) {
        [vocabulary, problem] = ['schema.org', isSchemaOrg(one) ? null : BAD_CONTEXT];
        for (const [term, meaning] of SCHEMA_TERMS) terms.set(term, meaning);
      } else [unknown, problem] = [true, null];
    } else if (typeof one === 'object') {
      problem = null;
      for (const [term, definition] of Object.entries(one as Record<string, unknown>)) {
        if (term === '@vocab') vocabulary = typeof definition === 'string' && isSchemaOrg(definition) ? 'schema.org' : 'other';
        else if (term.startsWith('@')) continue;
        else if (typeof definition === 'string' || definition === null) terms.set(term, definition);
        else if (typeof definition === 'object') {
          const { '@id': id, '@reverse': reverse } = definition as Record<string, unknown>;
          if (typeof id === 'string') terms.set(term, id);
          // A property the page turns around is one of its own
          else if (typeof reverse === 'string') terms.set(term, null);
        }
      }
    }
  };
  visit(value);
  return { vocabulary, terms, unknown, problem };
}

/** The keyword, schema.org term or other name (null) that a name stands for */
function meaningOf(written: string, context: Context, depth = 0): string | null {
  if (written.startsWith('@')) return written;
  const defined = context.terms.get(written);
  if (defined === null) return null;
  if (defined !== undefined && defined !== written && depth < 5) return meaningOf(defined, context, depth + 1);
  if (/^https?:/i.test(written)) return schemaOrgName(written);
  const colon = written.indexOf(':');
  if (colon > 0) {
    const prefix = written.slice(0, colon);
    const base = context.terms.get(prefix) ?? (prefix === 'schema' ? 'https://schema.org/' : null);
    return base ? schemaOrgName(base + written.slice(colon + 1)) : null;
  }
  return context.vocabulary === 'schema.org' && !context.unknown ? written : null;
}

const SUFFIX = /-(input|output)$/;

/** A field with its name resolved; none of its values is read yet */
function fieldOf(written: string, term: string | null, reversed = false): SchemaField {
  const suffix = (term && (SUFFIX.exec(term)?.[1] as SchemaField['suffix'])) || null;
  return { written, term: suffix ? term!.replace(SUFFIX, '') : term, suffix, reversed, values: [], issues: [] };
}

function newItem(format: SchemaFormat, types: SchemaTerm[], id: string | null, checked: boolean): SchemaItem {
  return { format, types, id, checked, fields: [], issues: [], missing: [], recommended: [] };
}

/** A page's structured data, unchecked */
export function readStructuredData($: CheerioAPI, baseUrl: string): SchemaEntry[] {
  let left = MAX_ITEMS;
  /** Whether what is wrong with the current script's context has been said */
  let told = false;

  const jsonItem = (data: Record<string, unknown>, outer: Context, depth: number): SchemaItem => {
    left--;
    const context = '@context' in data ? enter(outer, data['@context']) : outer;
    const types: SchemaTerm[] = [];
    let id: string | null = null;
    const fields: SchemaField[] = [];
    for (const [key, value] of Object.entries(data)) {
      const term = meaningOf(key, context);
      if (term === '@type') {
        for (const type of [value].flat()) if (typeof type === 'string' && type.trim()) types.push({ written: type.trim(), term: meaningOf(type.trim(), context) });
      } else if (term === '@id') {
        if (typeof value === 'string') id = value;
      } else if (term === '@reverse' && value && typeof value === 'object') {
        for (const [name, held] of Object.entries(value)) {
          const field = fieldOf(name, meaningOf(name, context), true);
          field.values = jsonValues(held, context, depth + 1);
          fields.push(field);
        }
      } else if (!term?.startsWith('@')) {
        const field = fieldOf(key, term);
        field.values = jsonValues(value, context, depth + 1);
        // JSON-LD drops a null, and so does an empty list
        if (field.values.length > 0) fields.push(field);
      }
    }
    const item = newItem('json-ld', types, id, !context.unknown && (context.vocabulary === 'schema.org' || types.some(({ term }) => term) || fields.some(({ term }) => term)));
    item.fields = fields;
    return item;
  };

  const jsonValues = (value: unknown, context: Context, depth: number): SchemaValue[] => {
    if (Array.isArray(value)) return value.flatMap((one) => jsonValues(one, context, depth));
    if (value === null || value === undefined) return [];
    if (typeof value !== 'object') return [{ kind: 'text', text: value as string | number | boolean }];
    const node = value as Record<string, unknown>;
    if ('@value' in node) return jsonValues(node['@value'], context, depth);
    for (const holder of ['@list', '@set']) if (holder in node) return jsonValues(node[holder], context, depth);
    const names = Object.keys(node);
    if (names.length === 0) return [];
    const id = names.length === 1 && meaningOf(names[0]!, context) === '@id' ? node[names[0]!] : undefined;
    if (typeof id === 'string') return [{ kind: 'reference', id }];
    if (left <= 0 || depth > MAX_DEPTH) return [];
    return [{ kind: 'item', item: jsonItem(node, context, depth) }];
  };

  /** The nodes of a document: of a list, and of a `@graph`, each its own */
  const jsonEntries = (data: unknown, outer: Context, depth = 0): SchemaEntry[] => {
    if (Array.isArray(data)) return data.flatMap((one) => jsonEntries(one, outer, depth));
    if (typeof data !== 'object' || data === null || left <= 0 || depth > MAX_DEPTH) return [];
    const node = data as Record<string, unknown>;
    const context = '@context' in node ? enter(outer, node['@context']) : outer;
    const graph = node['@graph'];
    const { '@graph': _, '@context': __, ...own } = node;
    const entries: SchemaEntry[] = [];
    // A graph's holder is an item too when it says what it is
    if (graph === undefined || Object.keys(own).some((key) => meaningOf(key, context) === '@type')) {
      const item = jsonItem(own, context, depth);
      // Said once for a script, not for each item of its graph
      if (context.problem && !told) item.issues.push(context.problem);
      told ||= context.problem !== null;
      entries.push({ kind: 'item', item, source: JSON.stringify(graph === undefined ? node : own, null, 2) });
    }
    if (graph !== undefined) entries.push(...jsonEntries(graph, context, depth + 1));
    return entries;
  };

  const entries: SchemaEntry[] = [];
  $('script[type="application/ld+json"]').each((_, element) => {
    const text = ($(element).html() ?? '').trim();
    if (!text) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      entries.push({ kind: 'unread', error: error instanceof Error ? error.message : 'It is not valid JSON.', source: text });
      return;
    }
    told = false;
    entries.push(...jsonEntries(parsed, NONE));
  });

  const markup = pageMarkup($, baseUrl);
  const holding = new Set<unknown>();
  const markupItem = (one: PageMarkup['top'][number]): SchemaItem => {
    left--;
    const types = one.written.map((written) => ({ written, term: one.syntax === 'rdfa' && !/[:/]/.test(written) ? (one.type.includes(written) ? written : null) : schemaOrgName(written.replace(/^schema:/i, 'https://schema.org/')) }));
    // Without a type, or with one of another vocabulary, a property's name means nothing schema.org knows of
    const ours = types.some(({ term }) => term);
    const item = newItem(one.syntax, types, one.id, ours);
    holding.add(one.data);
    const add = (name: string, term: string | null, value: unknown): void => {
      const field = fieldOf(name, term);
      for (const part of [value].flat()) {
        const inner = markup.byData.get(part);
        if (!inner) field.values.push({ kind: 'text', text: String(part) });
        // `itemref` can make an item hold itself
        else if (!holding.has(part) && left > 0 && holding.size < MAX_DEPTH) field.values.push({ kind: 'item', item: markupItem(inner) });
      }
      item.fields.push(field);
    };
    for (const [name, value] of Object.entries(one.data)) {
      if (!name.startsWith('@')) add(name, /^https?:/i.test(name) ? schemaOrgName(name) : ours && !name.includes(':') ? name : null, value);
    }
    for (const [name, value] of Object.entries(one.others.data)) add(name, null, value);
    holding.delete(one.data);
    // The markup reader finds texts last; a reader wants an item's name before what it holds
    const holdsItem = (field: SchemaField): number => Number(field.values.some(({ kind }) => kind === 'item'));
    item.fields.sort((a, b) => holdsItem(a) - holdsItem(b));
    return item;
  };
  for (const one of markup.top) if (left > 0) entries.push({ kind: 'item', item: markupItem(one), source: null });
  return entries;
}

/** The schema.org types of a page's data, nested ones too, in the order they come: `Product, Offer` */
export function schemaTypesOf($: CheerioAPI, baseUrl: string): string {
  const types = new Set<string>();
  for (const entry of readStructuredData($, baseUrl)) {
    if (entry.kind === 'item') for (const item of itemsIn(entry.item)) for (const type of schemaTypes(item)) if (type.length < 60) types.add(type);
  }
  return [...types].slice(0, MAX_TYPES).join(', ');
}
