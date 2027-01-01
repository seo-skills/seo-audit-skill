import type { CheerioAPI } from 'cheerio';
import type { AnyNode, Element } from 'domhandler';

/**
 * Represents a typed item of the page's structured data
 */
export interface TypedItem {
  /** The @type value (e.g., 'Article', 'Product') */
  type: string;
  /** The raw data object */
  data: Record<string, unknown>;
  /** Field names present in the item (excluding @-prefixed fields) */
  fields: string[];
  /** The property of another item this one is the value of; absent for a node of its own */
  within?: { key: string; data: Record<string, unknown> };
}

/**
 * Structured data written into the page's elements, as the objects JSON-LD
 * would hold, so the rules that check a type read all three syntaxes Google
 * accepts (Google Search Central, "Introduction to structured data markup").
 *
 * Microdata is read by the HTML standard's algorithm ("Microdata", values and
 * `itemref`), RDFa as RDFa Lite writes it (`vocab`, `typeof`, `property`,
 * `resource`, and `prefix:name`). Only schema.org types are kept.
 */

interface Item {
  type: string[];
  data: Record<string, unknown>;
  syntax: 'microdata' | 'rdfa';
  /** The types as written, those of other vocabularies too */
  written: string[];
  id: string | null;
  /** RDFa properties that are not schema.org's, by the name written: no rule reads them */
  others: { data: Record<string, unknown> };
}

/** All the page's markup holds, of schema.org or not: for whoever shows it as it is */
export interface PageMarkup {
  /** The items no other one holds, in document order */
  top: Item[];
  /** Every item, by the object that stands for it in the item that holds it */
  byData: ReadonlyMap<unknown, Item>;
}

/** A property whose value is its element's text, read once the walk is over */
interface TextValue {
  owners: Array<Pick<Item, 'data'>>;
  names: string[];
  from: number;
  to: number;
}

/** Longest text value kept: a rule asks whether there is one, and shows its start */
const MAX_TEXT = 500;
/** Items one element's `itemref` id is read into */
const MAX_REFERRERS = 20;

/** Properties that hold a list: one entry is a list of one, as JSON-LD writes it */
const LISTS = new Set(['mainEntity', 'itemListElement']);

const words = (value: string | undefined): string[] => (value ?? '').split(/\s+/).filter(Boolean);

/** `Product` of `https://schema.org/Product`, or null for another vocabulary */
function schemaName(url: string): string | null {
  return url.match(/^https?:\/\/(?:www\.)?schema\.org\/([^/#]+)$/i)?.[1] ?? null;
}

/** An RDFa term: bare under a schema.org `vocab`, or with the `schema:` prefix, or in full */
function rdfaName(term: string, vocab: boolean): string | null {
  if (/^schema:/i.test(term)) return term.slice(7);
  if (term.includes(':')) return schemaName(term);
  return vocab ? term : null;
}

const URL_ATTRIBUTE: Record<string, string> = {
  a: 'href',
  area: 'href',
  link: 'href',
  audio: 'src',
  embed: 'src',
  iframe: 'src',
  img: 'src',
  source: 'src',
  track: 'src',
  video: 'src',
  object: 'data',
};

/** The value an attribute of the element gives, or undefined when its text is the value */
function attributeValue(el: Element, resolve: (url: string) => string, rdfa: boolean): string | undefined {
  const { attribs, name } = el;
  // The standard reads `content` of <meta> alone; Google's own examples put it on others too
  if (attribs.content !== undefined) return attribs.content.trim();
  if (rdfa && attribs.resource) return resolve(attribs.resource);
  const url = URL_ATTRIBUTE[name];
  if (url && attribs[url] !== undefined) return resolve(attribs[url]);
  if (rdfa && (attribs.href ?? attribs.src) !== undefined) return resolve((attribs.href ?? attribs.src)!);
  if ((name === 'data' || name === 'meter') && attribs.value !== undefined) return attribs.value.trim();
  if (attribs.datetime !== undefined) return attribs.datetime.trim();
  return name === 'meta' ? '' : undefined;
}

function add(owner: Pick<Item, 'data'>, name: string, value: unknown): void {
  const known = owner.data[name];
  if (Array.isArray(known)) known.push(value);
  else if (known !== undefined) owner.data[name] = [known, value];
  else owner.data[name] = LISTS.has(name) ? [value] : value;
}

/** Where a walk is: the items a property belongs to, in each syntax */
interface Place {
  micro: Item[];
  rdfa: Item[];
  vocab: boolean;
}

/** Every item in the page's microdata and RDFa, in document order; `typed` are those of schema.org */
function readMarkup($: CheerioAPI, baseUrl: string): PageMarkup & { typed: TypedItem[] } {
  if ($('[itemscope], [typeof]').length === 0) return { typed: [], top: [], byData: new Map() };
  const resolve = (url: string): string => {
    try {
      return new URL(url.trim(), baseUrl).href;
    } catch {
      return url.trim();
    }
  };

  const items: Item[] = [];
  const every: Item[] = [];
  /** By microdata element, made before the walk: an itemref may name an element that comes first */
  const scopes = new Map<Element, Item>();
  const referrers = new Map<string, Item[]>();
  for (const el of $('[itemscope]').toArray() as Element[]) {
    const written = words(el.attribs.itemtype);
    const id = el.attribs.itemid ? resolve(el.attribs.itemid) : null;
    const item: Item = { type: written.flatMap((type) => schemaName(type) ?? []), data: {}, syntax: 'microdata', written, id, others: { data: {} } };
    if (item.type.length > 0) item.data['@type'] = item.type.length === 1 ? item.type[0] : item.type;
    scopes.set(el, item);
    for (const id of words(el.attribs.itemref)) {
      const known = referrers.get(id) ?? [];
      if (known.length < MAX_REFERRERS) known.push(item);
      referrers.set(id, known);
    }
  }

  const texts: TextValue[] = [];
  const parts: string[] = [];
  let length = 0;
  const open: Array<{ node: AnyNode; place: Place; closes?: TextValue[] }> = [{ node: $.root()[0], place: { micro: [], rdfa: [], vocab: false } }];
  while (open.length > 0) {
    const { node, place, closes } = open.pop()!;
    if (closes) {
      for (const text of closes) text.to = length;
      continue;
    }
    if (node.type === 'text') {
      const text = node.data.replace(/\s+/g, ' ');
      parts.push(text);
      length += text.length;
      continue;
    }
    if (!('children' in node)) continue;
    let inside = place;
    const waiting: TextValue[] = [];
    if ('attribs' in node) {
      const el = node as Element;
      if (el.name === 'script' || el.name === 'style') continue;
      const { attribs } = el;
      const vocab = attribs.vocab === undefined ? place.vocab : /^https?:\/\/(?:www\.)?schema\.org\/?$/i.test(attribs.vocab.trim());
      const referred = attribs.id === undefined ? undefined : referrers.get(attribs.id);
      const micro = referred ? [...new Set([...place.micro, ...referred])] : place.micro;

      const scope = scopes.get(el);
      const types = words(attribs.typeof).flatMap((term) => rdfaName(term, vocab) ?? []);
      const node_: Item | undefined =
        attribs.typeof === undefined
          ? undefined
          : {
              type: types,
              data: types.length > 0 ? { '@type': types.length === 1 ? types[0] : types } : {},
              syntax: 'rdfa',
              written: words(attribs.typeof),
              id: attribs.resource || attribs.about ? resolve((attribs.resource || attribs.about)!) : null,
              others: { data: {} },
            };
      for (const item of [scope, node_]) {
        if (!item) continue;
        every.push(item);
        if (item.type.length > 0) items.push(item);
      }

      const read = (owners: Array<Pick<Item, 'data'>>, names: string[], own: Item | undefined, rdfa: boolean) => {
        if (owners.length === 0 || names.length === 0) return;
        const value = own ? own.data : attributeValue(el, resolve, rdfa);
        if (value === undefined) {
          const text = { owners, names, from: length, to: length };
          texts.push(text);
          waiting.push(text);
        } else for (const owner of owners) if (owner.data !== value) for (const name of names) add(owner, name, value);
      };
      read(micro, words(attribs.itemprop), scope, false);
      read(
        place.rdfa,
        words(attribs.property).flatMap((term) => rdfaName(term, vocab) ?? []),
        node_,
        true
      );
      if (place.rdfa.length > 0) {
        read(place.rdfa.map(({ others }) => others), words(attribs.property).filter((term) => rdfaName(term, vocab) === null), node_, true);
      }
      inside = { micro: scope ? [scope] : micro, rdfa: node_ ? [node_] : place.rdfa, vocab };
    }
    if (waiting.length > 0) open.push({ node, place, closes: waiting });
    for (let i = node.children.length - 1; i >= 0; i--) open.push({ node: node.children[i], place: inside });
  }

  const all = parts.join('');
  for (const { owners, names, from, to } of texts) {
    const value = all.slice(from, Math.min(to, from + MAX_TEXT)).trim();
    for (const owner of owners) for (const name of names) add(owner, name, value);
  }

  const holders = new Map<unknown, NonNullable<TypedItem['within']>>();
  for (const { data } of items) {
    for (const [key, value] of Object.entries(data)) {
      for (const part of [value].flat()) if (part && typeof part === 'object' && !holders.has(part)) holders.set(part, { key, data });
    }
  }

  const typed = items.flatMap(({ type, data }) => {
    const within = holders.get(data);
    const fields = Object.keys(data).filter((key) => !key.startsWith('@'));
    return type.map((name) => ({ type: name, data, fields, ...(within && { within }) }));
  });
  const byData = new Map<unknown, Item>(every.map((item) => [item.data, item]));
  const held = new Set<unknown>();
  for (const { data, others } of every) for (const value of [...Object.values(data), ...Object.values(others.data)]) for (const part of [value].flat()) if (byData.has(part)) held.add(part);
  return { typed, top: every.filter(({ data }) => !held.has(data)), byData };
}

const read = new WeakMap<CheerioAPI, ReturnType<typeof readMarkup>>();

/** Read once for all the rules that ask */
function markupOf($: CheerioAPI, baseUrl: string): ReturnType<typeof readMarkup> {
  let markup = read.get($);
  if (!markup) {
    markup = readMarkup($, baseUrl);
    read.set($, markup);
  }
  return markup;
}

/** The page's microdata and RDFa items of schema.org */
export function markupItems($: CheerioAPI, baseUrl: string): TypedItem[] {
  return markupOf($, baseUrl).typed;
}

/** The page's microdata and RDFa as it is, other vocabularies too */
export function pageMarkup($: CheerioAPI, baseUrl: string): PageMarkup {
  return markupOf($, baseUrl);
}
