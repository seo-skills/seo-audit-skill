import { expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { brokenHtmlRule } from './broken-html.js';

const judge = async (body: string) => brokenHtmlRule.run(createTestContext(`<html><body><main><p>Text</p>${body}</body></html>`));

it.each([
  ['up to the next attribute, over a line end', '<a href="http\r\n</p></main><script type="application/ld+json">{}</script>', '<a href>'],
  ['on one line', '<a href="/a>Read</a><a href="/b">More</a>', '<a href>'],
  ['of an image', '<p><img src="/a.png alt=""></p><img src="/b.png" alt="">'.replace(' alt=""></p>', '></p>'), '<img src>'],
])('reports an address whose quote is never closed, %s', async (_, body, element) => {
  const result = await judge(body);
  expect(result.status).toBe('warn');
  expect(result.details).toMatchObject({ criticalCount: 1, categories: { 'unclosed-quote': 1 }, issues: [{ type: 'unclosed-quote', element }] });
});

it.each([
  ['its correct twin', '<a href="http://example.com/">Read</a></main><script type="application/ld+json">{}</script>'],
  ['markup in code', '<a href="javascript:show(\'<b>x</b>\')">Show</a>'],
  ['markup in a query', '<a href="https://example.com/share?text=<b>Read</b>">Share</a>'],
  ['markup in another attribute', '<a href="/a" data-tip="<b class=\'x\'>\n</b> name=">Read</a>'],
  ['an address over two lines', '<a href="/a\n">Read</a>'],
])('accepts %s', async (_, body) => {
  expect((await judge(body)).details?.categories).toMatchObject({ 'unclosed-quote': 0 });
});
