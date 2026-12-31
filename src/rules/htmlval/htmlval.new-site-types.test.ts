import { describe, it, expect } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { loremIpsumRule } from './lorem-ipsum.js';
import { missingCharsetRule } from './missing-charset.js';

describe('lorem ipsum in a code example', () => {
  it('is not placeholder text when an article shows it as code', async () => {
    const html =
      '<body><p>Rules between the posts:</p><pre rel="HTML"><code>&lt;article class="post"&gt;\n  &lt;h3&gt;Lorem ipsum dolor sit amet&lt;/h3&gt;\n&lt;/article&gt;</code></pre></body>';
    expect((await loremIpsumRule.run(createTestContext(html))).status).toBe('pass');
  });

  it('is still found in the page copy, also when tags split it', async () => {
    for (const html of [
      '<body><pre><code>x</code></pre><p>Lorem ipsum dolor sit amet.</p></body>',
      '<body><p>Lorem <b>ipsum</b> dolor</p></body>',
    ]) {
      expect((await loremIpsumRule.run(createTestContext(html))).status).toBe('fail');
    }
  });
});

describe('a charset <meta> outside <head>', () => {
  const box = '<div class="notice"><p>News</p></div>';
  const rest = '<!doctype html><html><head><meta charset="utf-8"><title>T</title></head><body></body></html>';
  const run = (html: string, headers: Record<string, string> = {}) => missingCharsetRule.run(createTestContext(html, { headers }));
  const HEADER = { 'content-type': 'text/html; charset=utf-8' };

  it('FIXED works in the first 1,024 bytes, where browsers look before they parse', async () => {
    expect(await run(box + rest, HEADER)).toMatchObject({ status: 'pass', details: { value: 'utf-8', inHead: false } });
    expect((await run(box + rest)).status).toBe('pass');
    expect((await run(box + rest.replace('charset="utf-8"', 'http-equiv="Content-Type" content="text/html; charset=utf-8"'))).status).toBe('pass');
  });

  it('is too late after them, and is not called absent', async () => {
    const late = box.repeat(40) + rest;
    expect(await run(late, HEADER)).toMatchObject({ status: 'warn', message: expect.stringContaining('is not in <head> and ends at byte') });
    expect(await run(late)).toMatchObject({ status: 'fail', message: expect.stringContaining('is not in <head>') });
  });

  it('is none in a comment or a script, nor without a charset', async () => {
    for (const hidden of ['<!-- <meta charset="utf-8"> -->', '<script>var a = \'<meta charset="utf-8">\';</script>', '<meta name="description" content="charset=utf-8">']) {
      expect((await run(`${hidden}${box}<p>Text</p>`, HEADER)).message).toContain('only declared in the HTTP Content-Type header, not in HTML');
    }
  });
});

describe('a charset <meta> past the first 1,024 bytes', () => {
  const late = `<!DOCTYPE html><html><head><script>${'/* theme */ '.repeat(120)}</script><meta charset="utf-8"><title>T</title></head><body></body></html>`;

  it('passes but says so when the Content-Type header names the encoding', async () => {
    const result = await missingCharsetRule.run(createTestContext(late, { headers: { 'content-type': 'text/html; charset=utf-8' } }));
    expect(result.status).toBe('pass');
    expect(result.message).toContain('Content-Type header');
    expect(result.details?.['endByte']).toBeGreaterThan(1024);
  });

  it('warns when nothing else names it', async () => {
    const result = await missingCharsetRule.run(createTestContext(late, { headers: { 'content-type': 'text/html' } }));
    expect(result.status).toBe('warn');
  });

  it('is fine within the first 1,024', async () => {
    const result = await missingCharsetRule.run(createTestContext('<html><head><meta charset="utf-8"></head><body></body></html>'));
    expect(result.message).toBe('Charset is declared via <meta charset>');
  });

  it('does not take an http-equiv Content-Type without a charset for a declaration', async () => {
    const html = (content: string) => `<html><head><meta http-equiv="content-type" content="${content}"></head><body></body></html>`;
    expect((await missingCharsetRule.run(createTestContext(html('text/html')))).status).toBe('fail');
    expect((await missingCharsetRule.run(createTestContext(html('text/html; charset=utf-8')))).status).toBe('pass');
  });
});
