import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { mojibakeRule } from './mojibake.js';

const run = (text: string) => mojibakeRule.run(createTestContext(`<html><body><p>${text}</p></body></html>`));

describe('corruption that ends in a no-break space', () => {
  it.each([
    ['a no-break space before a link', 'You may also contact\u00C2\u00A0<a href="/x">the office</a>'],
    ['an à', 'Bienvenue \u00C3\u00A0 Paris'],
    ['an à that ends its text', 'Bienvenue \u00C3\u00A0'],
  ])('fails %s', async (_, text) => {
    expect((await run(text)).status).toBe('fail');
  });

  it.each([
    ['plain no-break spaces', 'Prix\u00A0: 10\u00A0€'],
    ['a letter before an ordinary space', 'O AMANH\u00C3 chegou, a \u00C2 letra'],
  ])('passes %s', async (_, text) => {
    expect((await run(text)).status).toBe('pass');
  });
});
