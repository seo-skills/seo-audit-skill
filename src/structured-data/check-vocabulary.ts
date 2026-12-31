/**
 * Hold a page's structured data to the schema.org vocabulary.
 *
 * What schema.org itself allows is no mistake (https://schema.org/docs/datamodel.html,
 * "Conformance"): a text where a thing is expected, a Role in front of any
 * value, a property on an item of several types. It calls the list of a type's
 * properties "guidelines" rather than formal rules, so a known property on
 * another type is a warning, and only a name that schema.org does not have is
 * an error.
 */
import { itemsIn, schemaTypes, type IssueCode, type IssueLevel, type SchemaEntry, type SchemaField, type SchemaIssue, type SchemaItem, type SchemaValue } from './model.js';
import { schemaOrgName } from './read.js';
import type { SchemaProperty, Vocabulary } from './vocabulary.js';

const DATA_MODEL = 'https://schema.org/docs/datamodel.html';
const termUrl = (term: string): string => `https://schema.org/${term}`;

const issue = (level: IssueLevel, code: IssueCode, message: string, url: string): SchemaIssue => ({ source: 'schema.org', level, code, message, url });

/** `A`, `A or B`, `A, B or C` */
const either = (names: readonly string[]): string => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`);
const aOr = (names: readonly string[]): string => `${/^[AEIOU](?!RL)/.test(names[0] ?? '') ? 'an' : 'a'} ${either(names)}`;

/** Adds what is wrong to the items themselves */
export function checkVocabulary(entries: readonly SchemaEntry[], vocabulary: Vocabulary): void {
  const items = entries.flatMap((entry) => (entry.kind === 'item' ? [...itemsIn(entry.item)] : []));
  /** The types a page gives an `@id`, wherever it does */
  const typesOf = new Map<string, Set<string>>();
  for (const item of items) {
    if (!item.id || item.types.length === 0) continue;
    const known = typesOf.get(item.id) ?? new Set<string>();
    for (const { term, written } of item.types) known.add(term ?? written);
    typesOf.set(item.id, known);
  }
  for (const item of items) if (item.checked) checkItem(item, vocabulary, typesOf);
}

/** The types to judge an item by; null when one of them is not schema.org's or unknown, so nothing can be said of it */
function knownTypes(item: SchemaItem, vocabulary: Vocabulary, typesOf: ReadonlyMap<string, ReadonlySet<string>>): string[] | null {
  const declared = item.types.length > 0 ? item.types.map(({ term }) => term) : [...(item.id ? (typesOf.get(item.id) ?? []) : [])];
  const types = [...declared];
  // `additionalType` names a more specific type, often of another vocabulary
  for (const { term, values } of item.fields) {
    if (term === 'additionalType') for (const value of values) types.push(value.kind === 'text' ? schemaOrgName(String(value.text)) : null);
  }
  if (types.length === 0 || types.some((type) => type === null || !vocabulary.hasType(type))) return null;
  return types as string[];
}

function checkItem(item: SchemaItem, vocabulary: Vocabulary, typesOf: ReadonlyMap<string, ReadonlySet<string>>): void {
  for (const type of schemaTypes(item)) {
    if (!vocabulary.hasType(type)) {
      const near = vocabulary.nearType(type);
      item.issues.push(issue('error', 'unknown-type', `schema.org has no type "${type.slice(0, 80)}"${near ? `. It has ${near}` : ''}`, near ? termUrl(near) : 'https://schema.org/docs/full.html'));
    } else noteReplaced(item.issues, 'type', type, vocabulary);
  }

  const types = knownTypes(item, vocabulary, typesOf);
  const isRole = types?.some((type) => vocabulary.isA(type, 'Role')) ?? false;
  for (const field of item.fields) {
    const { term } = field;
    if (!term) continue;
    const property = vocabulary.property(term);
    if (!property) {
      const near = vocabulary.nearProperty(term);
      field.issues.push(issue('error', 'unknown-property', `schema.org has no property "${term.slice(0, 80)}"${near ? `. It has ${near}` : ''}`, near ? termUrl(near) : 'https://schema.org/docs/full.html'));
      continue;
    }
    noteReplaced(field.issues, 'property', term, vocabulary);
    // A Role repeats the property it stands in front of (https://blog.schema.org/2014/06/16/introducing-role/)
    if (types && !isRole && !field.reversed && !types.some((type) => property.domains.some((domain) => vocabulary.isA(type, domain)))) {
      field.issues.push(
        issue('warning', 'property-not-for-type', `schema.org lists ${term} for ${someOf(property.domains)}, not for ${either(types)}`, termUrl(term))
      );
    }
    if (!field.reversed && !field.suffix) checkValues(field, property, vocabulary, typesOf);
  }
}

const someOf = (names: readonly string[]): string => (names.length > 4 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} other types` : names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names.join(''));

function noteReplaced(issues: SchemaIssue[], what: string, term: string, vocabulary: Vocabulary): void {
  const newer = vocabulary.replacedBy(term);
  if (newer.length > 0) issues.push(issue('note', 'replaced', `schema.org has replaced this ${what} with ${either(newer)}`, termUrl(term)));
}

/** One issue for each thing that is wrong, however many of the values have it */
function checkValues(field: SchemaField, property: SchemaProperty, vocabulary: Vocabulary, typesOf: ReadonlyMap<string, ReadonlySet<string>>): void {
  const found = new Map<string, SchemaIssue>();
  let values = 0;
  for (const value of field.values) {
    values++;
    const problem = valueProblem(value, field.term!, property.ranges, vocabulary, typesOf);
    if (!problem) continue;
    const known = found.get(problem.message);
    if (known) known.times!++;
    else found.set(problem.message, { ...problem, times: 1 });
  }
  for (const { times, ...problem } of found.values()) field.issues.push(values > 1 ? { ...problem, times: times! } : problem);
}

function valueProblem(value: SchemaValue, name: string, ranges: readonly string[], vocabulary: Vocabulary, typesOf: ReadonlyMap<string, ReadonlySet<string>>): SchemaIssue | null {
  if (ranges.length === 0) return null;
  if (value.kind === 'text') {
    const problem = textProblem(value.text, ranges, vocabulary);
    if (problem) return issue('warning', 'wrong-value', problem, termUrl(name));
    // "Use '.' (Unicode 'FULL STOP') rather than ',' to indicate a decimal point", and the currency has a property of its own
    return PRICES.has(name) && !isNumber(String(value.text).trim()) && /\d/.test(String(value.text)) ? issue('warning', 'wrong-value', 'Not a plain number (1234.5): a point before the decimals, and no other separator or symbol', termUrl(name)) : null;
  }
  let types: string[] | null;
  if (value.kind === 'item') {
    if (!value.item.checked) return null;
    types = knownTypes(value.item, vocabulary, typesOf);
    if (!types) {
      const isUntyped = value.item.types.length === 0 && !(value.item.id && typesOf.has(value.item.id)) && value.item.fields.some(({ term }) => term);
      return isUntyped ? issue('note', 'untyped', `The value has no @type: schema.org expects ${aOr(shortRanges(ranges, vocabulary))}`, DATA_MODEL) : null;
    }
  } else {
    // A pointer: judged by the item it points at, where the page has one
    types = [...(typesOf.get(value.id) ?? [])];
    if (types.length === 0 || types.some((type) => !vocabulary.hasType(type))) return null;
  }
  if (types.some((type) => vocabulary.isA(type, 'Role') || ranges.some((range) => vocabulary.isA(type, range)))) return null;
  // `{"@type": "WebPage", "@id": …}` where a URL is expected names that page's address
  if (ranges.includes('URL') && value.kind === 'reference') return null;
  return issue('warning', 'wrong-type', `schema.org expects ${aOr(shortRanges(ranges, vocabulary))} here, not ${aOr([types.join(' and ')])}`, termUrl(name));
}

const shortRanges = (ranges: readonly string[], vocabulary: Vocabulary): string[] => {
  const things = ranges.filter((range) => !vocabulary.isDataType(range));
  return [...things, ...ranges.filter((range) => vocabulary.isDataType(range))].slice(0, 5);
};

/** Text by their type, and a number by what schema.org says of them */
const PRICES = new Set(['price', 'lowPrice', 'highPrice', 'minPrice', 'maxPrice']);

/** Quantities that are written as text of a fixed form */
const isDuration = (range: string): boolean => range === 'Duration';

/**
 * What a plain value cannot be read as, or null. Only the forms schema.org
 * fixes are judged, and only where nothing else is allowed: a `price` may be
 * any text, and a `startDate` may not.
 */
function textProblem(value: string | number | boolean, ranges: readonly string[], vocabulary: Vocabulary): string | null {
  const text = String(value).trim();
  // An empty value says nothing; whether something is missing is for the ones that need it
  if (text === '') return null;
  const named = schemaOrgName(text) ?? (/^schema:\w+$/.test(text) ? text.slice(7) : null);
  const enumerations = ranges.filter((range) => vocabulary.isA(range, 'Enumeration'));
  const takesText = ranges.some((range) => vocabulary.isA(range, 'Text') && range !== 'URL');

  if (enumerations.length > 0) {
    const members = enumerations.flatMap((enumeration) => vocabulary.members(enumeration));
    const isMember = (name: string): boolean => members.includes(name) || (vocabulary.hasType(name) && enumerations.some((enumeration) => vocabulary.isA(name, enumeration)));
    const name = named ?? text;
    if (isMember(name)) return null;
    const isElsewhere = !named && /^[a-z][a-z0-9+.-]*:/i.test(text);
    const others = ranges.filter((range) => !enumerations.includes(range) && range !== 'URL');
    // With no list of members there is nothing to hold it to, and an address elsewhere names a member of another list
    if (members.length > 0 && !isElsewhere && (named || others.length === 0)) {
      const near = members.find((member) => member.toLowerCase() === name.replace(/\s+/g, '').toLowerCase());
      return `Not a member of ${either(enumerations)}${near ? `. Write ${near}` : ''}`;
    }
    if (members.length > 0 && isElsewhere) return null;
    ranges = others;
    if (ranges.length === 0) return null;
  }
  if (takesText) return null;

  if (typeof value === 'boolean' && !ranges.includes('Boolean')) return `${value} is no value for this: schema.org expects ${aOr(shortRanges(ranges, vocabulary))}`;
  // A name, or the address of the thing: schema.org takes it for the thing itself
  if (ranges.some((range) => !vocabulary.isDataType(range) && !isDuration(range) && !(range === 'QuantitativeValue' && ranges.some(isDuration)))) return null;

  const forms: Array<[range: string, fits: (text: string) => boolean, words: string]> = [
    ['Date', isDate, 'a date in ISO 8601 (2026-01-31)'],
    ['DateTime', isDate, 'a date and time in ISO 8601 (2026-01-31T09:00:00+00:00)'],
    ['Time', isTime, 'a time in ISO 8601 (09:00)'],
    ['Duration', isIsoDuration, 'a duration in ISO 8601 (PT1H30M)'],
    ['Boolean', (one) => /^(?:true|false)$/i.test(named ?? one), 'true or false'],
    ['Number', isNumber, 'a plain number (1234.5)'],
    ['Integer', (one) => isNumber(one) && Number.isInteger(Number(one)), 'a whole number'],
    ['URL', isAddress, 'an address (https://example.com/)'],
  ];
  const asked = forms.filter(([range]) => ranges.includes(range));
  if (asked.length === 0 || asked.some(([, fits]) => fits(text))) return null;
  // The one slip that a reader of "not a date" would not see
  const joined = text.replace(/^(\d{4}-\d{2}-\d{2}) +(?=\d{2}:)/, '$1T').replace(/ +(?=[+-]\d{2}:?\d{2}$)/, '');
  if (joined !== text && asked.some(([, fits]) => fits === isDate) && isDate(joined)) return `Not a date in ISO 8601, which has a T before the time and no space: ${joined}`;
  // Date and DateTime are one thing to say
  const words = asked.filter(([range]) => range !== 'DateTime' || !ranges.includes('Date')).map(([, , said]) => said);
  return `Not ${words.join(' or ')}`;
}

const DATE = /^([+-]?\d{4})(?:-?(\d{2})(?:-?(\d{2}))?|-?W\d{2}(?:-?[1-7])?|-\d{3})?$/;
const CLOCK = /^(?:[01]\d|2[0-3])(?::?[0-5]\d(?::?(?:[0-5]\d|60)(?:[.,]\d+)?)?)?(?:Z|[+-]\d{2}(?::?\d{2})?)?$|^24:?00(?::?00(?:\.0+)?)?(?:Z|[+-]\d{2}(?::?\d{2})?)?$/i;

export function isDate(text: string): boolean {
  const [day, ...clock] = text.split(/T/i);
  if (clock.length > 1 || (clock.length === 1 && !CLOCK.test(clock[0]!))) return false;
  const match = DATE.exec(day!);
  if (!match) return false;
  const [, year, month, date] = match;
  if (month === undefined) return true;
  if (Number(month) < 1 || Number(month) > 12) return false;
  return date === undefined || (Number(date) >= 1 && Number(date) <= new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate());
}

const isTime = (text: string): boolean => /^T?\d{2}:/i.test(text) && CLOCK.test(text.replace(/^T/i, ''));

const isIsoDuration = (text: string): boolean =>
  /^[+-]?P(?=.*\d)(?:\d+(?:[.,]\d+)?Y)?(?:\d+(?:[.,]\d+)?M)?(?:\d+(?:[.,]\d+)?W)?(?:\d+(?:[.,]\d+)?D)?(?:T(?=\d)(?:\d+(?:[.,]\d+)?H)?(?:\d+(?:[.,]\d+)?M)?(?:\d+(?:[.,]\d+)?S)?)?$/.test(text);

const isNumber = (text: string): boolean => /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text);

/** A relative address is one; words are not */
function isAddress(text: string): boolean {
  if (/^[a-z][a-z0-9+.-]*:/i.test(text)) return URL.canParse(text);
  return !/\s/.test(text) && !/^www\./i.test(text) && URL.canParse(text, 'https://example.com/');
}
