import { afterAll, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readJsonFile } from './json-file.js';

const dir = fs.mkdtempSync(join(tmpdir(), 'seomator-json-file-'));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
const file = join(dir, 'report.json');
const read = (text: string, whole?: number) => {
  fs.writeFileSync(file, text);
  return readJsonFile(file, whole);
};

const VALUE = {
  text: 'a "quoted" \\ backslash, comma } ] and ğüşİ 漢字 🙂',
  numbers: [0, -1.5, 2e21, 1e-7],
  words: [true, false, null],
  empty: { list: [], object: {}, text: '' },
  nested: [[[1, [2, { deep: ['x', { y: 'z' }] }]]], { 'odd "key": {': [{ a: 1 }, { a: 2 }] }],
};

describe('readJsonFile', () => {
  // From one string for the whole document down to one for every value
  it.each([Infinity, 200, 40, 8, 1])('reads what JSON.parse reads, %s bytes at a time', (whole) => {
    for (const text of [JSON.stringify(VALUE), JSON.stringify(VALUE, null, 2), `\n ${JSON.stringify(VALUE, null, '\t')} \r\n`]) {
      expect(read(text, whole)).toEqual(VALUE);
    }
    expect(read('"text"', whole)).toBe('text');
    expect(read('[]', whole)).toEqual([]);
    expect(Object.keys(read('{"__proto__": {"a": 1}, "b": 2}', whole) as object)).toEqual(['__proto__', 'b']);
  });

  it.each(['{"a": [1, 2', '{"a": 1 "b": 2}', '{"a" 1}', '[1, 2}', '{"a": "never closed', '[1,]', ''])('refuses %s as JSON.parse does', (text) => {
    for (const whole of [Infinity, 1]) expect(() => read(text, whole)).toThrow(SyntaxError);
  });
});
