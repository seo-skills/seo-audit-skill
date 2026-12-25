import { describe, expect, it } from 'vitest';
import { mainContentHash, stableText } from './stable-text.js';

describe('stable text', () => {
  it.each([
    ['a build id', 'Built from 9f3c2ab17d', 'Built from 0d4e81bb20'],
    ['a UUID', 'id 0b9c1f5e-7a57-4c3e-9a2b-3d8f7e6a5b4c end', 'id 11111111-2222-4333-8444-555555555abc end'],
    ['a long token', 'nonce r4nd0mT0kenValue99x', 'nonce an0therT0kenValue1'],
    ['a relative time', 'Posted 3 minutes ago', 'Posted 2 hours ago'],
    ['a date and time', 'Now 2026-12-25 12:30:05', 'Now 2026-12-26 08:01:59'],
    ['case and spacing', 'Two  words', 'two\n words'],
  ])('reads %s as no change', (_, before, after) => {
    expect(mainContentHash(before)).toBe(mainContentHash(after));
  });

  it.each([
    ['a price', 'Costs 19 euro', 'Costs 29 euro'],
    ['a word', 'We ship today', 'We ship tomorrow'],
    ['a product name', 'The iphone15pro', 'The iphone16pro'],
  ])('reads %s as a change', (_, before, after) => {
    expect(mainContentHash(before)).not.toBe(mainContentHash(after));
  });

  it('has no hash without text', () => {
    expect(stableText(' 12:30 ')).toBe('');
    expect(mainContentHash(' 12:30 ')).toBeUndefined();
  });
});
