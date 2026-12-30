/**
 * `streamJson` writes what `JSON.stringify(value, replacer, indent)` would,
 * in pieces, so a report too long for one V8 string can still be written.
 * A crawl of 1,772 heavy pages made a 416 MB report; one of about 2,700 pages
 * threw a RangeError from `JSON.stringify` after the whole crawl had run.
 */
import { describe, it, expect, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { streamJson } from './json.js';
import { writeReport } from '../commands/audit.js';
import { makeAuditResult, simpleSpec } from '../storage/audits-db/test-fixtures.js';

function streamed(value: unknown, indent?: number): { text: string; chunks: string[] } {
  const chunks: string[] = [];
  streamJson(value, (chunk) => chunks.push(chunk), indent);
  return { text: chunks.join(''), chunks };
}

/** Every shape JSON.stringify treats specially */
const EDGE_CASES = {
  text: 'quotes " backslash \\ newline \n tab \t unicode é 🙂  ',
  numbers: [0, -0, 1.5, -2e-7, 1e21, NaN, Infinity, -Infinity],
  booleans: [true, false],
  nothing: null,
  omittedInObject: undefined,
  fn: () => 1,
  sym: Symbol('s'),
  holes: [undefined, () => 1, Symbol('s'), 1],
  // biome-ignore lint/suspicious/noSparseArray: the hole is what is tested
  sparse: [1, , 3],
  empty: { object: {}, array: [], nested: { inner: [] } },
  onlyOmitted: { a: undefined, b: () => 1 },
  date: new Date('2026-12-10T08:00:00.000Z'),
  withToJSON: { toJSON: (key: string) => ({ calledWith: key }) },
  boxed: [new Number(3), new String('s'), new Boolean(false)],
  deep: { a: { b: { c: { d: [{ e: [1, [2, [3]]] }] } } } },
  'key with "quotes"': 1,
};

describe('streamJson', () => {
  it('writes exactly what JSON.stringify writes, indented', () => {
    expect(streamed(EDGE_CASES).text).toBe(JSON.stringify(EDGE_CASES, null, 2));
  });

  it('writes exactly what JSON.stringify writes, without an indent', () => {
    expect(streamed(EDGE_CASES, 0).text).toBe(JSON.stringify(EDGE_CASES));
  });

  it('writes an audit result exactly as JSON.stringify does', () => {
    const result = makeAuditResult('https://example.com/', simpleSpec('https://example.com/', 'warn'));
    expect(streamed(result).text).toBe(JSON.stringify(result, null, 2));
  });

  it.each([
    ['a string', 'x'],
    ['a number', 42],
    ['null', null],
    ['an empty object', {}],
    ['an empty array', []],
  ])('writes %s at the top level as JSON.stringify does', (_label, value) => {
    expect(streamed(value).text).toBe(JSON.stringify(value, null, 2));
  });

  it('hands a large value over in pieces of about a megabyte', () => {
    const page = 'p'.repeat(400);
    const large = Array.from({ length: 6000 }, (_, i) => ({ url: `https://example.com/${i}`, html: page }));
    const { text, chunks } = streamed(large);
    expect(text).toBe(JSON.stringify(large, null, 2));
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) expect(chunk.length).toBeLessThan(1.1 * 1024 * 1024);
  });

  it('throws on a circular reference, as JSON.stringify does', () => {
    const loop: Record<string, unknown> = { name: 'loop' };
    loop.self = loop;
    expect(() => streamed(loop)).toThrow(TypeError);
  });

  it('writes a value seen twice but not inside itself', () => {
    const shared = { shared: true };
    const value = { a: shared, b: [shared, shared] };
    expect(streamed(value).text).toBe(JSON.stringify(value, null, 2));
  });
});

describe('writeReport with streamed contents', () => {
  let dir = '';
  afterEach(() => {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  });

  it('writes the pieces to the report path and leaves no temporary file', () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seomator-stream-'));
    const out = path.join(dir, 'reports', 'audit.json');
    const value = { pages: Array.from({ length: 3000 }, (_, i) => ({ i, text: 'é'.repeat(200) })) };
    writeReport(out, (write) => streamJson(value, write), 'Report');
    expect(fs.readFileSync(out, 'utf-8')).toBe(JSON.stringify(value, null, 2));
    expect(fs.readdirSync(path.dirname(out))).toEqual(['audit.json']);
  });

  it('keeps the previous report and removes the partial file when writing fails part way', () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seomator-stream-'));
    const out = path.join(dir, 'audit.json');
    fs.writeFileSync(out, '{"previous":true}');
    const loop: Record<string, unknown> = { pages: Array.from({ length: 5000 }, () => 'x'.repeat(400)) };
    loop.self = loop;
    expect(() => writeReport(out, (write) => streamJson(loop, write), 'Report')).toThrow(TypeError);
    expect(fs.readFileSync(out, 'utf-8')).toBe('{"previous":true}');
    expect(fs.readdirSync(dir)).toEqual(['audit.json']);
  });
});
