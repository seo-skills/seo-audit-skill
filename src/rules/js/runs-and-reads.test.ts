import { load } from 'cheerio';
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { descriptionModifiedRule } from './description-modified.js';
import { documentWriteRule } from './document-write.js';

describe('js-document-write', () => {
  const status = async (script: string) => (await documentWriteRule.run(createTestContext(`<body>${script}</body>`))).status;

  it.each([
    '<script type="text/template">document.write("a")</script>',
    '<script type="application/json">{"a":"document.write(1)"}</script>',
    '<script>/* document.write("a") */ start();</script>',
    '<script>\n  // document.write("a")\nstart();</script>',
  ])('is silent on what does not run: %s', async (script) => {
    expect(await status(script)).toBe('pass');
  });

  it.each([
    '<script>document.write("a")</script>',
    '<script type="module">document.write("a")</script>',
    '<script type="text/javascript; charset=utf-8">document.write("a")</script>',
    '<script>var a = "/*"; document.write(a); var b = "*/";</script>',
    '<script>load("http://example.com/a.js"); document.write("a")</script>',
  ])('reports a call: %s', async (script) => {
    expect(await status(script)).toBe('warn');
  });
});

describe('js-description-modified', () => {
  const status = async (raw: string, rendered: string) => {
    const page = (text: string) => `<html><head><meta name="description" content="${text}"></head><body></body></html>`;
    return (await descriptionModifiedRule.run(createTestContext(page(raw), { rendered$: load(page(rendered)), renderedHtml: page(rendered) }))).status;
  };
  it('compares words, not spaces', async () => {
    expect(await status('Kettles and\n   pans ', 'Kettles and pans')).toBe('pass');
    expect(await status('Kettles and pans', 'Kettles and pots')).toBe('warn');
  });
});
