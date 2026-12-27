import { describe, expect, it } from 'vitest';
import { formatItemForDisplay, valueText } from './RuleCard.js';

describe('the details of a finding', () => {
  it.each([
    [null, '—'],
    [undefined, '—'],
    ['', '—'],
    [0, '0'],
    [false, 'No'],
    [['a', null], 'a, —'],
    [[], '—'],
    [{ lcp: 2.5, cls: null, by: { tag: 'img' } }, 'lcp: 2.5, by: tag: img'],
  ])('writes %j as a reader reads it', (value, text) => expect(valueText(value)).toBe(text));

  it('never writes "null" or "[object Object]" in a list', () => {
    expect(formatItemForDisplay(null)).toBe('—');
    expect(formatItemForDisplay({ rule: 'x', at: { line: 3 }, more: null })).toBe('rule: x, at: line: 3');
    expect(formatItemForDisplay({ src: '/a.png', statusCode: 404 })).toBe('/a.png (404)');
  });
});
