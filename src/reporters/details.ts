/**
 * A finding's details as text, for the reports people and models read. The
 * JSON report keeps every field as it is.
 */

interface PrintOptions {
  /** Leave out empty strings, lists and objects too */
  skipEmpty?: boolean;
}

/** Whether a value says nothing: undefined, null, NaN; with `skipEmpty`, also "", [] and {}. Never 0 or false. */
function saysNothing(value: unknown, { skipEmpty }: PrintOptions): boolean {
  if (value === undefined || value === null || (typeof value === 'number' && Number.isNaN(value))) return true;
  if (!skipEmpty) return false;
  return value === '' || (typeof value === 'object' && Object.keys(value).length === 0);
}

/** A value as JSON would write it, without the parts that say nothing */
function pruned(value: unknown, options: PrintOptions): unknown {
  if (Array.isArray(value)) return value.map((item) => pruned(item, options)).filter((item) => !saysNothing(item, options));
  if (typeof value !== 'object' || value === null) return value;
  const written = value as Record<string, unknown> & { toJSON?: () => unknown };
  if (typeof written.toJSON === 'function') return written.toJSON();
  return Object.fromEntries(
    Object.entries(written)
      .map(([key, item]) => [key, pruned(item, options)] as const)
      .filter(([, item]) => !saysNothing(item, options))
  );
}

/** Each field that says something, with its value as text */
export function printedDetails(details: Record<string, unknown> | undefined, options: PrintOptions = {}): Array<[key: string, text: string]> {
  return Object.entries(details ?? {}).flatMap(([key, value]): Array<[string, string]> => {
    const kept = pruned(value, options);
    if (saysNothing(kept, options)) return [];
    return [[key, typeof kept === 'object' ? JSON.stringify(kept) : String(kept)]];
  });
}
