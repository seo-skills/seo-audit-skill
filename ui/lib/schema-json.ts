/** A page's structured data as JSON to paste somewhere, whichever of the three syntaxes the page wrote it in */

import type { SchemaEntry, SchemaItem, SchemaValue } from '../../src/structured-data/model.js';

const valueIn = (value: SchemaValue): unknown => (value.kind === 'text' ? value.text : value.kind === 'reference' ? { '@id': value.id } : itemOf(value.item));
const oneOrAll = <T>(all: readonly T[]): T | readonly T[] => (all.length === 1 ? all[0]! : all);

function itemOf(item: SchemaItem): Record<string, unknown> {
  const plain: Array<[string, unknown]> = [];
  const reversed: Array<[string, unknown]> = [];
  for (const field of item.fields) (field.reversed ? reversed : plain).push([field.written, oneOrAll(field.values.map(valueIn))]);
  return Object.fromEntries([
    ...(item.types.length > 0 ? [['@type', oneOrAll(item.types.map(({ term, written }) => term ?? written))] as const] : []),
    ...(item.id !== null ? [['@id', item.id] as const] : []),
    ...plain,
    ...(reversed.length > 0 ? [['@reverse', Object.fromEntries(reversed)] as const] : []),
  ]);
}

/** A script that is not JSON has no place in it; the screen says how many were left out */
export function schemaJson(entries: readonly SchemaEntry[]): string {
  const items = entries.flatMap((entry) => (entry.kind === 'item' ? [{ ...(entry.item.checked && { '@context': 'https://schema.org' }), ...itemOf(entry.item) }] : []));
  return JSON.stringify(oneOrAll(items), null, 2);
}
