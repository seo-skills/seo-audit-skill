/** Signs of a mistake that somebody else wrote, or that a page shows because it is about them */
import { describe, expect, it } from 'vitest';
import type { AuditRule } from '../../types.js';
import { createTestContext } from '../../testing/test-context.js';
import { loremIpsumRule } from '../htmlval/lorem-ipsum.js';
import { mojibakeRule } from './mojibake.js';
import { placeholderTextRule } from './placeholder-text.js';
import { unrenderedMarkupRule } from './unrendered-markup.js';

const run = (rule: AuditRule, body: string, { title = 'A page', url = 'https://example.com/a', head = '' } = {}) =>
  rule.run(createTestContext(`<html lang="en"><head><title>${title}</title>${head}</head><body><main><h1>${title}</h1>${body}</main></body></html>`, { url }));
const status = async (...args: Parameters<typeof run>) => (await run(...args)).status;
const ARTICLE = '<script type="application/ld+json">{"@type":"BlogPosting","headline":"A page"}</script>';

const SIGNS: Array<[rule: AuditRule, sign: string, subject: string]> = [
  [placeholderTextRule, 'Hello {{name}}, welcome', 'How to write a template in Liquid'],
  [loremIpsumRule, 'Lorem ipsum dolor sit amet', 'Why designers use lorem ipsum'],
  [mojibakeRule, 'Our caf\u00C3\u00A9 is open', 'Unicode and UTF-8 for beginners'],
  [unrenderedMarkupRule, 'It is **very important** here', 'A short guide to Markdown'],
];

describe.each(SIGNS)('$id', (rule, sign, subject) => {
  it('finds the sign in the text of the page, and allows that it may be an example', async () => {
    const result = await run(rule, `<p>${sign}</p>`);
    expect(['warn', 'fail']).toContain(result.status);
    expect(result.message).toMatch(/unless the page shows it as an example/i);
  });

  it('leaves it to the readers who wrote it', async () => {
    for (const box of ['<ol class="comment-list"><li class="comment">$</li></ol>', '<div id="comments"><div class="comment-body">$</div></div>', '<div itemprop="comment">$</div>']) {
      expect(await status(rule, box.replace('$', `<p>${sign}</p>`)), box).toBe('pass');
    }
  });

  it('reads the text of a page whose body or main content is named after its comments', async () => {
    expect(await status(rule, `<div class="comments open"><h1>A page</h1><p>${sign}</p></div>`)).not.toBe('pass');
  });

  it('passes a page that is about it', async () => {
    expect(await status(rule, `<p>${sign}</p>`, { title: subject })).toBe('pass');
  });

  it('reads a quotation in an article for broken characters alone', async () => {
    expect(await status(rule, `<blockquote><p>${sign}</p></blockquote>`, { head: ARTICLE })).toBe(rule === mojibakeRule ? 'fail' : 'pass');
  });
});

describe('what stays a mistake', () => {
  it('is the filler of a theme in a testimonial, and in a headline of its own', async () => {
    expect(await status(loremIpsumRule, '<blockquote><p>Lorem ipsum dolor sit amet</p></blockquote>')).not.toBe('pass');
    expect(await status(loremIpsumRule, '<p>Lorem ipsum dolor sit amet</p>', { title: 'Lorem ipsum' })).not.toBe('pass');
    expect(await status(loremIpsumRule, '<p>Lorem ipsum dolor sit amet</p>', { title: 'Lorem ipsum dolor | Example' })).not.toBe('pass');
  });

  it('is broken text in documentation, which shows templates and filler on purpose', async () => {
    const url = 'https://docs.example.com/a';
    expect(await status(placeholderTextRule, '<p>Hello {{name}}, welcome</p>', { url })).toBe('pass');
    expect(await status(placeholderTextRule, '<p>TODO: say what happens at the end of the list</p>', { url })).toBe('warn');
    expect(await status(loremIpsumRule, '<p>Lorem ipsum dolor sit amet</p>', { url })).toBe('pass');
    expect(await status(mojibakeRule, '<p>Our caf\u00C3\u00A9 is open</p>', { url })).toBe('fail');
    expect(await status(unrenderedMarkupRule, '<p>It is **very important** here</p>', { url })).toBe('warn');
  });

  it('is named in the details where only the comments hold broken text', async () => {
    const result = await run(mojibakeRule, '<ol class="comment-list"><li class="comment">The best bagels of Montr\u00C3\u00A9al</li></ol>');
    expect(result).toMatchObject({ status: 'pass', message: expect.stringContaining("a reader's comment holds some"), details: { byOthers: [expect.stringContaining('Montr')] } });
  });
});
