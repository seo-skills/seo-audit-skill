/**
 * A page's structured data as one tree, whichever of the three syntaxes it is
 * written in. Pure: read by the rules, the dashboard's API and `ui/`.
 */

export type SchemaFormat = 'json-ld' | 'microdata' | 'rdfa';

/** Whose rule an issue is: the vocabulary's, or one of Google's search features' */
export type IssueSource = 'schema.org' | 'google';

/**
 * `error`: schema.org has no such name, or Google requires what is missing.
 * `warning`: it can be read, but not as it is meant to be.
 * `note`: worth knowing, wrong by nobody's documentation. Never counted.
 */
export type IssueLevel = 'error' | 'warning' | 'note';

export type IssueCode =
  | 'no-context'
  | 'unknown-type'
  | 'unknown-property'
  | 'property-not-for-type'
  | 'wrong-value'
  | 'wrong-type'
  | 'untyped'
  | 'replaced'
  | 'missing'
  | 'not-supported'
  | 'retired';

export interface SchemaIssue {
  source: IssueSource;
  level: IssueLevel;
  code: IssueCode;
  /** What is wrong, in a sentence that names no value of the page */
  message: string;
  /** Google: the result it is about (`Product snippet`) */
  feature?: string;
  /** Where the source says so */
  url: string;
  /** Of a property with several values, how many have it; absent for one */
  times?: number;
  /** Another check of the audit that reports and scores the same gap */
  scoredBy?: string;
}

/** A name as written, and the schema.org term it stands for */
export interface SchemaTerm {
  written: string;
  /** Null for a term of another vocabulary, which is not checked */
  term: string | null;
}

export type SchemaValue =
  | { kind: 'text'; text: string | number | boolean }
  | { kind: 'item'; item: SchemaItem }
  /** `{"@id": …}` alone: a pointer to an item described elsewhere */
  | { kind: 'reference'; id: string };

export interface SchemaField extends SchemaTerm {
  /** `-input` and `-output` of an action's property (https://schema.org/docs/actions.html) */
  suffix: 'input' | 'output' | null;
  /** Written under `@reverse`: it is a property of the values, and points here */
  reversed: boolean;
  values: SchemaValue[];
  issues: SchemaIssue[];
}

export interface MissingField {
  /** `offers`, or several of which one is enough */
  names: string[];
  issue: SchemaIssue;
}

export interface RecommendedFields {
  feature: string;
  url: string;
  fields: string[];
}

export interface SchemaItem {
  format: SchemaFormat;
  types: SchemaTerm[];
  id: string | null;
  /** False when its names are not schema.org's, as far as can be told: shown, not checked */
  checked: boolean;
  fields: SchemaField[];
  /** About the item as a whole and its types */
  issues: SchemaIssue[];
  /** Fields Google requires that are not there, in the order of its documentation */
  missing: MissingField[];
  /** Fields Google recommends that are not there, for each result the item is read for */
  recommended: RecommendedFields[];
}

/** One top-level piece of the page's structured data, in document order: an item, or a script that is not JSON */
export type SchemaEntry =
  | { kind: 'item'; item: SchemaItem; /** JSON-LD: the item as written */ source: string | null }
  | { kind: 'unread'; error: string; source: string };

export const schemaTypes = (item: Pick<SchemaItem, 'types'>): string[] => item.types.flatMap(({ term }) => term ?? []);

/** `Product`, `Product and Car`; as written for a type of another vocabulary */
export const typeName = (item: Pick<SchemaItem, 'types'>): string => item.types.map(({ written, term }) => term ?? written).join(' and ');

export interface IssueCounts {
  'schema.org': number;
  google: number;
  /** Scripts that are not JSON, which neither of the two can read */
  unread: number;
}

/** The issues of one item's own rows, not of the items in it */
export const issuesOf = (item: SchemaItem): SchemaIssue[] => [
  ...item.issues,
  ...item.fields.flatMap((field) => field.issues),
  ...item.missing.map(({ issue }) => issue),
];

/** An item and every item inside it, from the outside in */
export function* itemsIn(item: SchemaItem): Generator<SchemaItem> {
  yield item;
  for (const field of item.fields) for (const value of field.values) if (value.kind === 'item') yield* itemsIn(value.item);
}

/** What is wrong on a page, one for each issue shown. Notes are not counted. */
export function countIssues(entries: Iterable<SchemaEntry>): IssueCounts {
  const total: IssueCounts = { 'schema.org': 0, google: 0, unread: 0 };
  for (const entry of entries) {
    if (entry.kind === 'unread') total.unread++;
    else for (const item of itemsIn(entry.item)) for (const issue of issuesOf(item)) if (issue.level !== 'note') total[issue.source]++;
  }
  return total;
}

/** One issue with its place, for a flat list */
export interface IssueRow {
  /** From the top of the page's data: `Product > offers > Offer` */
  place: string;
  format: SchemaFormat;
  type: string;
  /** Empty when it is about the item as a whole */
  field: string;
  level: IssueLevel;
  /** Null for a script that is not JSON */
  source: IssueSource | null;
  message: string;
  result: string | null;
  documentation: string | null;
}

/** Every issue of a page in the order of its data, notes too */
export function issueRows(entries: Iterable<SchemaEntry>): IssueRow[] {
  const rows: IssueRow[] = [];
  const visit = (item: SchemaItem, above: string): void => {
    const type = typeName(item) || '(no type)';
    const place = above + type;
    const add = (field: string, issue: SchemaIssue): void => {
      rows.push({ place, format: item.format, type, field, level: issue.level, source: issue.source, message: issue.message, result: issue.feature ?? null, documentation: issue.url });
    };
    for (const issue of item.issues) add('', issue);
    for (const { names, issue } of item.missing) add(names.join(' or '), issue);
    for (const field of item.fields) {
      for (const issue of field.issues) add(field.written, issue);
      for (const value of field.values) if (value.kind === 'item') visit(value.item, `${place} > ${field.written} > `);
    }
  };
  for (const entry of entries) {
    if (entry.kind === 'item') visit(entry.item, '');
    else rows.push({ place: 'script', format: 'json-ld', type: '', field: '', level: 'error', source: null, message: `Not valid JSON: ${entry.error}`, result: null, documentation: null });
  }
  return rows;
}
