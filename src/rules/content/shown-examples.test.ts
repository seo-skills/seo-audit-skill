/** Template syntax and Markdown a page shows on purpose, and marks that are neither */
import { describe, expect, it } from 'vitest';
import type { AuditContext, AuditRule } from '../../types.js';
import { createTestContext } from '../../testing/test-context.js';
import { placeholderTextRule } from './placeholder-text.js';
import { unrenderedMarkupRule } from './unrendered-markup.js';

const run = async (rule: AuditRule, body: string, extra: Partial<AuditContext> = {}, head = '') =>
  rule.run(createTestContext(`<html lang="en"><head>${head}</head><body>${body}</body></html>`, extra));

describe('content-placeholder-text', () => {
  it.each(['Örneğin ülke için {{country}} seçin', 'Ülke, örn. {{country}}', 'Das Land, z. B. {{country}}', 'Zum Beispiel {{country}}', 'Par exemple {{country}}', 'Por ejemplo {{country}}', 'Ad esempio {{country}}', 'For example, {{country}}'])(
    'takes "%s" for an example',
    async (text) => {
      expect((await run(placeholderTextRule, `<p>${text}</p>`)).status).toBe('pass');
    }
  );

  it('still finds a tag left before such a word, or beside a longer one', async () => {
    expect((await run(placeholderTextRule, '<p>Merhaba {{name}}, örneğin bugün</p>')).status).toBe('fail');
    expect((await run(placeholderTextRule, '<p>Las por ejemplos {{name}}</p>')).status).toBe('fail');
  });

  const address = '<p>In English: <a href="#">https://shop.test/apps/{{app_id}}/settings</a></p>';
  it('takes the form of an address on a documentation page for an example', async () => {
    for (const url of ['https://example.com/docs/publish', 'https://docs.example.com/publish']) {
      expect(await run(placeholderTextRule, address, { url })).toMatchObject({ status: 'pass', details: { examples: ['{{app_id}}'] } });
    }
  });

  it('still finds such an address elsewhere, and takes a bare tag in documentation for an example', async () => {
    expect((await run(placeholderTextRule, address, { url: 'https://example.com/pricing' })).status).toBe('fail');
    const url = 'https://example.com/docs/publish';
    expect((await run(placeholderTextRule, '<p>Hello {{name}}</p>', { url })).status).toBe('pass');
    expect((await run(placeholderTextRule, '<p>https://shop.test/{{app_id}} by {{author}}</p>', { url })).status).toBe('pass');
    expect((await run(placeholderTextRule, '<p>Hello {{name}}</p>')).message).toContain('Unless the page shows it as an example');
  });
});

describe('content-unrendered-markup', () => {
  it.each(['"Scan to book a table for ___ at ___"', 'Written by A*** Y***', 'Written by J***n D***e', 'Card **** 1234 ****'])('does not take "%s" for Markdown', async (text) => {
    expect((await run(unrenderedMarkupRule, `<p>${text}</p>`)).status).toBe('pass');
  });

  it.each(['See ***this offer*** today', 'See ___this offer___ today', '**Free delivery:** always', '__Free delivery__ always'])('still finds "%s"', async (text) => {
    expect((await run(unrenderedMarkupRule, `<p>${text}</p>`)).status).toBe('warn');
  });

  const image = 'Our latest product! ![Latest](https://example.com/product.jpg)';
  it('takes Markdown for an example on a page about it, after words that give one', async () => {
    expect((await run(unrenderedMarkupRule, `<p>Write the answer in Markdown.</p><p>For instance, the answer looks like this:</p>${image}<p>Next</p>`)).status).toBe('pass');
    expect((await run(unrenderedMarkupRule, '<p>In Markdown, e.g. **bold**.</p>')).status).toBe('pass');
  });

  it('still finds it without such words, on a page that does not name Markdown, and in a paragraph of its own', async () => {
    expect((await run(unrenderedMarkupRule, `<p>Write the answer in Markdown.</p><p>${image}</p>`)).status).toBe('warn');
    expect((await run(unrenderedMarkupRule, '<p>For example, **our plans** start low.</p>')).status).toBe('warn');
    expect((await run(unrenderedMarkupRule, '<p>We write Markdown, for instance.</p><p>See **this offer** today.</p>')).status).toBe('warn');
  });
});
