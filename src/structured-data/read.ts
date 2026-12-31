/**
 * Read a page's JSON-LD, microdata and RDFa into one kind of tree.
 *
 * JSON-LD names are resolved through `@context` as JSON-LD 1.1 does it, as far
 * as schema.org is concerned: a default vocabulary, prefixes, terms with their
 * maps, types and contexts of their own, `@base`, and nested contexts. A
 * context at another address is not fetched, so what it names is shown and not
 * checked. A name of another vocabulary is no mistake.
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

/** What the page says a name of its own stands for */
interface Term {
  /** An address, another name or a keyword; null for a name taken out, absent when only the rest is said */
  id?: string | null;
  /** The property is one of the value's, pointing here */
  reversed?: true;
  /** `@language`, `@index`, `@type`, `@id`: the value's keys are then no properties */
  containers: readonly string[];
  /** `@id`, `@vocab` or `@json`, when the definition says how to read a text */
  type?: unknown;
  /** A context for the inside of the value, or of the items of this type */
  scoped?: { context: unknown };
}

interface Context {
  /** What a bare name belongs to */
  vocabulary: 'schema.org' | 'other';
  /** Names and prefixes the page defines */
  terms: ReadonlyMap<string, Term>;
  /** Set where a context was named that is not known: anything may mean anything */
  unknown: boolean;
  problem: SchemaIssue | null;
  /** What a relative `@id` starts from, and what it was before any `@base` */
  base: string;
  pageBase: string;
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
const withoutContext = (pageBase: string): Context => ({ vocabulary: 'schema.org', terms: new Map(), unknown: false, problem: NO_CONTEXT, base: pageBase, pageBase });
/** schema.org's own context names `type` and `id` for the keywords */
const SCHEMA_TERMS: ReadonlyArray<[string, Term]> = [['type', '@type'], ['id', '@id'], ['schema', 'https://schema.org/']].map(([name, id]) => [name!, { id: id!, containers: [] }]);

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function termOf(definition: unknown): Term | null {
  if (typeof definition === 'string' || definition === null) return { id: definition, containers: [] };
  if (!isObject(definition)) return null;
  const { '@id': id, '@reverse': reverse, '@container': container, '@type': type } = definition;
  return {
    ...(typeof reverse === 'string' ? { id: reverse, reversed: true as const } : (typeof id === 'string' || id === null) && { id }),
    containers: [container].flat().filter((one) => typeof one === 'string'),
    ...(type !== undefined && { type }),
    ...('@context' in definition && { scoped: { context: definition['@context'] } }),
  };
}

const resolved = (address: string, base: string): string => (URL.canParse(address, base) ? new URL(address, base).href : address);

function enter(context: Context, value: unknown): Context {
  let { vocabulary, unknown, problem, base } = context;
  const terms = new Map(context.terms);
  const visit = (one: unknown): void => {
    if (Array.isArray(one)) return one.forEach(visit);
    if (one === null) {
      // JSON-LD: null takes away every definition so far
      terms.clear();
      [vocabulary, unknown, base] = ['other', false, context.pageBase];
    } else if (typeof one === 'string') {
      if (isSchemaOrg(one) || /^(?:www\.)?schema\.org\/?$/i.test(one.trim())) {
        [vocabulary, problem] = ['schema.org', isSchemaOrg(one) ? null : BAD_CONTEXT];
        for (const [name, term] of SCHEMA_TERMS) terms.set(name, term);
      } else [unknown, problem] = [true, null];
    } else if (isObject(one)) {
      problem = null;
      // It takes in a context at another address
      if ('@import' in one) unknown = true;
      if (typeof one['@base'] === 'string') base = resolved(one['@base'], base);
      for (const [name, definition] of Object.entries(one)) {
        const term = name.startsWith('@') ? null : termOf(definition);
        if (term) terms.set(name, term);
      }
      if ('@vocab' in one) {
        const vocab = one['@vocab'];
        vocabulary = typeof vocab === 'string' && isSchemaOrg(withoutPrefix(vocab, terms) ?? vocab) ? 'schema.org' : 'other';
      }
    }
  };
  visit(value);
  return { ...context, vocabulary, terms, unknown, problem, base };
}

/** The address `s:name` is short for; null without a prefix the page defines */
function withoutPrefix(written: string, terms: Context['terms'], depth = 0): string | null {
  const colon = written.indexOf(':');
  if (colon < 0 || written.startsWith('//', colon + 1)) return null;
  const prefix = written.slice(0, colon);
  const base = terms.get(prefix)?.id ?? (prefix === 'schema' ? 'https://schema.org/' : null);
  if (!base) return null;
  return ((depth < 5 && withoutPrefix(base, terms, depth + 1)) || base) + written.slice(colon + 1);
}

/** The keyword, schema.org term or other name (null) that a name stands for */
function meaningOf(written: string, context: Context, depth = 0): string | null {
  if (written.startsWith('@')) return written;
  const id = context.terms.get(written)?.id;
  if (id === null) return null;
  if (id !== undefined && id !== written && depth < 5) return meaningOf(id, context, depth + 1);
  if (/^https?:/i.test(written)) return schemaOrgName(written);
  if (written.indexOf(':') > 0) return schemaOrgName(withoutPrefix(written, context.terms) ?? '');
  return context.vocabulary === 'schema.org' && !context.unknown ? written : null;
}

/** `#mug` and `https://example.com/mug#mug` are one item on that page. An empty one would be the page itself, and is a plugin's way to say nothing. */
const idOf = (written: string, { terms, base }: Context): string => (written === '' || written.startsWith('_:') ? written : resolved(withoutPrefix(written, terms) ?? written, base));

const doesPropagate = (context: unknown, unsaid: boolean): boolean => {
  const said = [context].flat().find((one) => isObject(one) && '@propagate' in one) as Record<string, unknown> | undefined;
  return said ? said['@propagate'] === true : unsaid;
};

/** The containers whose keys are no properties */
const MAPS = new Set(['@language', '@index', '@type', '@id']);

const literal = (value: unknown): SchemaValue => ({ kind: 'text', text: typeof value === 'object' ? JSON.stringify(value) : (value as string | number | boolean) });

/** `application/ld+json; charset=utf-8` is JSON-LD too */
const isJsonLd = (type = ''): boolean => type.split(';')[0]!.trim().toLowerCase() === 'application/ld+json';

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

  /** Texts the page says are the `@id` of an item: they are only when the page has that item */
  const pointers: Array<{ value: SchemaValue; written: string }> = [];
  /** Nodes under `@included`, which stand beside the one that has them */
  const beside: SchemaEntry[] = [];

  /** `key` is what a map of items by type or by `@id` says of this one */
  const jsonItem = (data: Record<string, unknown>, outer: Context, depth: number, key: { type?: string; id?: string } = {}): SchemaItem => {
    left--;
    const context = '@context' in data ? enter(outer, data['@context']) : outer;
    /** What the items inside start from: a context of a type is for its own item alone */
    let passedOn = '@context' in data && !doesPropagate(data['@context'], true) ? outer : context;
    const written = Object.entries(data).flatMap(([name, value]) => (meaningOf(name, context) === '@type' ? [value].flat() : [])).concat(key.type ?? []);
    const types = written.filter((type): type is string => typeof type === 'string' && type.trim() !== '').map((type) => ({ written: type.trim(), term: meaningOf(type.trim(), context) }));
    let own = context;
    for (const type of types.map(({ written: name }) => name).sort()) {
      const scoped = context.terms.get(type)?.scoped;
      if (!scoped) continue;
      own = enter(own, scoped.context);
      if (doesPropagate(scoped.context, false)) passedOn = own;
    }

    let id: string | null = key.id === undefined ? null : idOf(key.id, context);
    const fields: SchemaField[] = [];
    const add = (name: string, value: unknown, isTurned = false): void => {
      const term = own.terms.get(name);
      const field = fieldOf(name, meaningOf(name, own), isTurned !== (term?.reversed ?? false));
      field.values = valuesOf(value, term, term?.scoped ? enter(passedOn, term.scoped.context) : passedOn, depth + 1);
      // JSON-LD drops a null, and so does an empty list
      if (field.values.length > 0) fields.push(field);
    };
    const readAll = (node: Record<string, unknown>): void => {
      for (const [name, value] of Object.entries(node)) {
        const term = meaningOf(name, own);
        if (term === '@id') {
          if (typeof value === 'string') id = idOf(value, own);
        } else if (term === '@reverse') {
          if (isObject(value)) for (const [turned, held] of Object.entries(value)) add(turned, held, true);
        } else if (term === '@nest') {
          for (const nest of [value].flat()) if (isObject(nest)) readAll(nest);
        } else if (term === '@included') {
          for (const one of [value].flat()) if (isObject(one) && left > 0 && depth <= MAX_DEPTH) beside.push({ kind: 'item', item: jsonItem(one, passedOn, depth + 1), source: JSON.stringify(one, null, 2) });
        } else if (!term?.startsWith('@')) add(name, value);
      }
    };
    readAll(data);
    const item = newItem('json-ld', types, id, !own.unknown && (own.vocabulary === 'schema.org' || types.some(({ term }) => term) || fields.some(({ term }) => term)));
    item.fields = fields;
    return item;
  };

  /** The values of a property, read as its definition says */
  const valuesOf = (value: unknown, term: Term | undefined, context: Context, depth: number): SchemaValue[] => {
    if (term?.type === '@json') return value === null || value === undefined ? [] : [literal(value)];
    const { containers = [] } = term ?? {};
    // A map: its keys are languages, types or anything the page likes, and no properties
    if (isObject(value) && containers.some((one) => MAPS.has(one)) && Object.keys(value).every((key) => !key.startsWith('@') || key === '@none')) {
      return Object.entries(value).flatMap(([key, held]) =>
        [held].flat().flatMap((one): SchemaValue[] => {
          const inGraph = containers.includes('@graph') && isObject(one) && '@graph' in one ? one['@graph'] : one;
          const by = key === '@none' ? null : containers.includes('@type') ? 'type' : containers.includes('@id') ? 'id' : null;
          if (!by || !isObject(inGraph)) return valuesOf(inGraph, by === 'type' ? { ...term, containers: [], type: '@id' } : { ...term, containers: [] }, context, depth);
          return left <= 0 || depth > MAX_DEPTH ? [] : [{ kind: 'item', item: jsonItem(inGraph, context, depth, { [by]: key }) }];
        })
      );
    }
    if (containers.includes('@graph') && isObject(value) && '@graph' in value) return jsonValues(value['@graph'], context, depth);
    if (term?.type === '@id' || term?.type === '@vocab') {
      return [value].flat().flatMap((one): SchemaValue[] => {
        if (typeof one !== 'string') return jsonValues(one, context, depth);
        const name = term.type === '@vocab' && (context.terms.has(one) || one.includes(':')) ? meaningOf(one, context) : null;
        if (name) return [{ kind: 'text', text: `https://schema.org/${name}` }];
        const pointer: SchemaValue = { kind: 'reference', id: idOf(one, context) };
        pointers.push({ value: pointer, written: one });
        return [pointer];
      });
    }
    return jsonValues(value, context, depth);
  };

  const jsonValues = (value: unknown, context: Context, depth: number): SchemaValue[] => {
    if (Array.isArray(value)) return value.flatMap((one) => jsonValues(one, context, depth));
    if (value === null || value === undefined) return [];
    if (!isObject(value)) return [literal(value)];
    const names = Object.keys(value);
    if (names.length === 0) return [];
    const keywords = new Map(names.map((name) => [meaningOf(name, context), value[name]]));
    // One value, though it be an object: JSON that is kept as it is
    if (keywords.has('@value')) return keywords.get('@value') === null ? [] : [literal(keywords.get('@value'))];
    for (const holder of ['@list', '@set']) if (keywords.has(holder)) return jsonValues(keywords.get(holder), context, depth);
    const id = names.length === 1 ? keywords.get('@id') : undefined;
    if (typeof id === 'string') return [{ kind: 'reference', id: idOf(id, context) }];
    if (left <= 0 || depth > MAX_DEPTH) return [];
    return [{ kind: 'item', item: jsonItem(value, context, depth) }];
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
      const item = jsonItem('@context' in node ? { ...own, '@context': node['@context'] } : own, outer, depth);
      // Said once for a script, not for each item of its graph
      if (context.problem && !told) item.issues.push(context.problem);
      told ||= context.problem !== null;
      entries.push({ kind: 'item', item, source: JSON.stringify(graph === undefined ? node : own, null, 2) });
    }
    if (graph !== undefined) entries.push(...jsonEntries(graph, context, depth + 1));
    return entries;
  };

  const entries: SchemaEntry[] = [];
  $('script[type]').each((_, element) => {
    if (!isJsonLd($(element).attr('type'))) return;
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
    entries.push(...jsonEntries(parsed, withoutContext(baseUrl)), ...beside.splice(0));
  });
  if (pointers.length > 0) {
    const ids = new Set(entries.flatMap((entry) => (entry.kind === 'item' ? [...itemsIn(entry.item)].map(({ id }) => id) : [])));
    for (const { value, written } of pointers) if (value.kind === 'reference' && !ids.has(value.id)) Object.assign(value, { kind: 'text', text: written, id: undefined });
  }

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
