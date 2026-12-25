import type { AuditResult } from '../types.js';

/**
 * Custom JSON replacer function to handle Date objects
 * Converts Date objects to ISO string format
 */
function jsonReplacer(_key: string, value: unknown): unknown {
  if (value instanceof Date) {
    return value.toISOString();
  }
  return value;
}

/**
 * Render the audit result as formatted JSON
 *
 * One string holds the whole report, so a large crawl's result can be past
 * the longest string V8 builds. Write reports with {@link streamJson}.
 *
 * @param result - The audit result to render
 * @param prettyPrint - Whether to format with indentation (default: true)
 * @returns JSON string representation
 */
export function renderJsonReport(result: AuditResult, prettyPrint = true): string {
  if (prettyPrint) {
    return JSON.stringify(result, jsonReplacer, 2);
  }
  return JSON.stringify(result, jsonReplacer);
}

/** One value on one line, as every JSON report writes it */
export function stringifyValue(value: unknown): string {
  return JSON.stringify(value, jsonReplacer);
}

/** Text is handed to the writer in pieces of about this many characters */
const CHUNK_CHARS = 1 << 20;

/**
 * Write `value` as JSON to `write`, a piece at a time.
 *
 * The text is exactly `JSON.stringify(value, jsonReplacer, indent)`, but no
 * one string holds all of it. A crawl of 1,772 heavy pages made a 416 MB
 * report; one of about 2,700 is past V8's longest string (536,870,888
 * characters), and `JSON.stringify` threw a RangeError after the whole crawl
 * had run.
 *
 * Each value is read the way `JSON.stringify` reads it: `toJSON` first, then
 * the replacer. A key whose value comes out `undefined`, a function or a
 * symbol is left out of an object and written `null` in an array. A circular
 * reference throws a TypeError, as it does there.
 */
export function streamJson(value: unknown, write: (chunk: string) => void, indent = 2): void {
  const gap = ' '.repeat(indent);
  const newline = indent > 0 ? '\n' : '';
  const colon = indent > 0 ? ': ' : ':';
  const open = new Set<object>();
  let pending: string[] = [];
  let pendingChars = 0;

  const emit = (text: string): void => {
    pending.push(text);
    pendingChars += text.length;
    if (pendingChars >= CHUNK_CHARS) flush();
  };
  const flush = (): void => {
    if (pending.length === 0) return;
    const chunk = pending.join('');
    pending = [];
    pendingChars = 0;
    write(chunk);
  };

  const writeValue = (current: unknown, depth: number): void => {
    if (!isContainer(current)) {
      emit(JSON.stringify(current));
      return;
    }
    if (open.has(current)) throw new TypeError('Converting circular structure to JSON');
    open.add(current);
    const inner = newline + gap.repeat(depth + 1);
    const close = newline + gap.repeat(depth);

    if (Array.isArray(current)) {
      if (current.length === 0) {
        emit('[]');
      } else {
        for (let i = 0; i < current.length; i++) {
          emit((i === 0 ? '[' : ',') + inner);
          const item = resolve(String(i), current[i]);
          if (isOmitted(item)) emit('null');
          else writeValue(item, depth + 1);
        }
        emit(close + ']');
      }
    } else {
      let first = true;
      for (const key of Object.keys(current)) {
        const item = resolve(key, (current as Record<string, unknown>)[key]);
        if (isOmitted(item)) continue;
        emit((first ? '{' : ',') + inner + JSON.stringify(key) + colon);
        first = false;
        writeValue(item, depth + 1);
      }
      emit(first ? '{}' : close + '}');
    }
    open.delete(current);
  };

  const root = resolve('', value);
  if (!isOmitted(root)) writeValue(root, 0);
  flush();
}

/** The value `JSON.stringify` serializes for `key`: `toJSON` first, then the replacer */
function resolve(key: string, value: unknown): unknown {
  let current = value;
  if (current !== null && (typeof current === 'object' || typeof current === 'bigint')) {
    const toJSON = (current as { toJSON?: unknown }).toJSON;
    if (typeof toJSON === 'function') current = toJSON.call(current, key);
  }
  return jsonReplacer(key, current);
}

/** Values `JSON.stringify` drops from an object and writes as `null` in an array */
function isOmitted(value: unknown): boolean {
  return value === undefined || typeof value === 'function' || typeof value === 'symbol';
}

/** An object or array; boxed primitives are written as their value */
function isContainer(value: unknown): value is object {
  return (
    typeof value === 'object' &&
    value !== null &&
    !(value instanceof Number || value instanceof String || value instanceof Boolean)
  );
}

/** `value` as the bytes of a JSON document, which may be longer than one string can be */
export function jsonBytes(value: unknown, indent = 2): Buffer {
  const chunks: Buffer[] = [];
  streamJson(value, (chunk) => chunks.push(Buffer.from(chunk, 'utf-8')), indent);
  return Buffer.concat(chunks);
}

/**
 * Print a value as JSON.
 *
 * A report past V8's longest string makes building it throw a RangeError;
 * that one is streamed to stdout instead, with the same text.
 * @param value - The audit result, or another document made of one
 * @param indent - Spaces a level; 0 puts it all on one line
 */
export function outputJsonReport(value: unknown, indent = 2): void {
  try {
    console.log(JSON.stringify(value, jsonReplacer, indent));
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    streamJson(value, (chunk) => process.stdout.write(chunk), indent);
    process.stdout.write('\n');
  }
}
