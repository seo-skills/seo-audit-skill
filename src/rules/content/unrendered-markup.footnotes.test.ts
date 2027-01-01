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

  it('passes the marks a guide shows, in any markup language or beside their effect', async () => {
    for (const language of ['Markdown', 'AsciiDoc', 'reStructuredText', 'CommonMark']) {
      expect((await run(`Write ${language} here, for example: **bold**`)).status, language).toBe('pass');
    }
    const table = (effect: string) => `<table><tr><td>_**italic and bold**_</td><td>${effect}</td></tr></table>`;
    expect((await run(table('<em><strong>italic and bold</strong></em>'))).status).toBe('pass');
    expect((await run(table('italic and bold'))).status).toBe('warn');
    expect((await run(table('<strong>Price</strong>'))).status).toBe('warn');
    // The same marks left in the text too are still a mistake, and so is a text that only names the language
    expect((await run(`Our team writes AsciiDoc and **ships fast**`)).status).toBe('warn');
  });
});
