import { describe, expect, it } from 'vitest';
import { parseHosts, parseIntValue } from './cli-values.js';

describe('parseIntValue', () => {
  it('takes a whole number in range', () => {
    expect(parseIntValue('50', 'max-pages', 1, 10000)).toBe(50);
    expect(parseIntValue(' 1 ', 'max-pages', 1, 10000)).toBe(1);
  });

  it.each(['50x', '5.5', '1e3', '', 'x', '0', '10001', '-5'])('refuses "%s" instead of reading part of it', (value) => {
    expect(() => parseIntValue(value, 'max-pages', 1, 10000)).toThrow('max-pages must be between 1 and 10000');
  });
});

describe('parseHosts', () => {
  it('splits a list, and names the entry that is not a host', () => {
    expect(parseHosts('docs.example.com, *.dev.example.com,')).toEqual(['docs.example.com', '*.dev.example.com']);
    expect(() => parseHosts('docs.example.com,https://x.test/')).toThrow('"https://x.test/" must be a hostname');
  });
});
