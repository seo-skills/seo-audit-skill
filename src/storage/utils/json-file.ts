import * as fs from 'fs';
import * as path from 'path';

/** Bytes parsed as one string: well under V8's longest, 536,870,888 characters */
const WHOLE = 256 * 1024 * 1024;

/** A JSON file too large to read, with what to do instead */
export class JsonFileTooLargeError extends Error {
  constructor(file: string, bytes: number) {
    super(
      `${path.basename(file)} is ${(bytes / 1024 ** 3).toFixed(1)} GB, more than can be read as one JSON document. ` +
        'Write reports that large with --format ndjson, one record a line, or read the stored audit: seomator report --list, seomator pages, seomator compare.'
    );
    this.name = 'JsonFileTooLargeError';
  }
}

/**
 * The value a JSON file holds, whatever its length.
 *
 * `JSON.parse(readFileSync(file, 'utf-8'))` throws past the longest string V8
 * builds, which the report of a 10,000-page crawl is. A longer file is read as
 * bytes, and an object or array too long for one string is taken apart into
 * its members, each parsed by itself.
 *
 * @param whole - The most bytes parsed as one string; for tests
 * @throws {JsonFileTooLargeError} Over 2 GB, the most Node reads at once
 */
export function readJsonFile(file: string, whole = WHOLE): unknown {
  let bytes: Buffer;
  try {
    bytes = fs.readFileSync(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ERR_FS_FILE_TOO_LARGE') throw new JsonFileTooLargeError(file, fs.statSync(file).size);
    throw error;
  }
  const start = skipSpace(bytes, 0);
  let end = bytes.length;
  while (end > start && isSpace(bytes[end - 1]!)) end--;
  return parse(bytes, start, end, whole);
}

const [QUOTE, BACKSLASH, COMMA, COLON, OPEN, CLOSE, LIST, LIST_END] = [0x22, 0x5c, 0x2c, 0x3a, 0x7b, 0x7d, 0x5b, 0x5d];
const isSpace = (byte: number): boolean => byte === 0x20 || byte === 0x0a || byte === 0x0d || byte === 0x09;

function skipSpace(bytes: Buffer, at: number): number {
  while (at < bytes.length && isSpace(bytes[at]!)) at++;
  return at;
}

function parse(bytes: Buffer, start: number, end: number, whole: number): unknown {
  const first = bytes[start];
  const isObject = first === OPEN;
  if (end - start <= whole || (!isObject && first !== LIST)) return JSON.parse(bytes.toString('utf-8', start, end));

  const list: unknown[] = [];
  const object: Record<string, unknown> = {};
  let at = skipSpace(bytes, start + 1);
  if (at === end - 1) return isObject ? object : list;
  for (;;) {
    let key = '';
    if (isObject) {
      const keyEnd = valueEnd(bytes, at);
      key = JSON.parse(bytes.toString('utf-8', at, keyEnd)) as string;
      at = skipSpace(bytes, keyEnd);
      if (bytes[at] !== COLON) throw new SyntaxError(`Expected ":" at byte ${at}`);
      at = skipSpace(bytes, at + 1);
    }
    const next = valueEnd(bytes, at);
    const value = parse(bytes, at, next, whole);
    // Defined, not assigned: "__proto__" is a key like any other to JSON.parse
    if (isObject) Object.defineProperty(object, key, { value, enumerable: true, writable: true, configurable: true });
    else list.push(value);
    at = skipSpace(bytes, next);
    if (at >= end - 1) break;
    if (bytes[at] !== COMMA) throw new SyntaxError(`Expected "," at byte ${at}`);
    at = skipSpace(bytes, at + 1);
  }
  if (bytes[end - 1] !== (isObject ? CLOSE : LIST_END)) throw new SyntaxError('The document ends in the middle of a value');
  return isObject ? object : list;
}

/** Where the value that starts at `at` ends, by its brackets and quotes alone */
function valueEnd(bytes: Buffer, at: number): number {
  let depth = 0;
  for (let i = at; i < bytes.length; i++) {
    const byte = bytes[i]!;
    if (byte === QUOTE) {
      for (i++; i < bytes.length && bytes[i] !== QUOTE; i++) if (bytes[i] === BACKSLASH) i++;
      if (depth === 0) return i + 1;
    } else if (byte === OPEN || byte === LIST) {
      depth++;
    } else if (byte === CLOSE || byte === LIST_END) {
      // A number or word that ends its container
      if (depth === 0) return i;
      if (--depth === 0) return i + 1;
    } else if (depth === 0 && (byte === COMMA || isSpace(byte))) {
      return i;
    }
  }
  throw new SyntaxError('The document ends in the middle of a value');
}
