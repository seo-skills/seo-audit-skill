/** Asterisks and underscores that are no Markdown */
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { unrenderedMarkupRule } from './unrendered-markup.js';
const run = (text: string) => unrenderedMarkupRule.run(createTestContext(`<html><body><p>${text}</p></body></html>`));

describe('content-unrendered-markup', () => {
  it.each(['Open until 19:15**, on Fridays until 19:45**', 'What the f**k is this b**t', 'The file main__a1B__.js and __DIR__', 'Replace __{key}__ first'])('passes "%s"', async (text) => {
    expect((await run(text)).status).toBe('pass');
  });

  it.each(['Read **this part** first', 'The date: **INVOICE DATE **', '商品は**無料配送**です'])('still reports "%s"', async (text) => {
    expect((await run(text)).status).toBe('warn');
  });
});
