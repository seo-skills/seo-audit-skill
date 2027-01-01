/** What each item of a JSON-LD breadcrumb needs: a name, an address, and a position counted from 1 */
import { expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { structuredDataBreadcrumbRule } from './breadcrumb.js';

const run = async (items: unknown[], ...others: object[]) => {
  const nodes = [{ '@type': 'BreadcrumbList', itemListElement: items }, ...others];
  return structuredDataBreadcrumbRule.run(createTestContext(`<script type="application/ld+json">${JSON.stringify({ '@graph': nodes })}</script>`, { url: 'https://example.com/a/b/c' }));
};
const step = (position: unknown, more: object = {}) => ({ '@type': 'ListItem', position, name: 'Shoes', item: 'https://example.com/a', ...more });
const none = { name: undefined };

it.each([
  ['positions from 0', [step(0), step(1)], 'positions start at 0'],
  ['an empty name', [step(1, { name: undefined, item: { '@id': 'https://example.com/', name: '' } }), step(2)], '1 item without a name: it is item 1 of 2'],
  ['no name beside a plain address', [step(1), step(2, none), step(3, none)], '2 items without a name: the first is item 2 of 3'],
  ['no address in the middle', [step(1), step(2, { item: undefined }), step(3)], 'without the address of its page'],
])('warns about %s', async (_what, items, said) => {
  const result = await run(items);
  expect(result.status).toBe('warn');
  expect(result.message).toContain(said);
  expect(result.details!.recommendation).toContain('from 1');
});

it('does not judge the list of a noindex page, as it asks none for one', async () => {
  const page = (robots: string) => `<meta name="robots" content="${robots}"><ol itemscope itemtype="https://schema.org/BreadcrumbList"><li itemprop="itemListElement">Search</li></ol>`;
  const status = async (html: string) => (await structuredDataBreadcrumbRule.run(createTestContext(html, { url: 'https://example.com/a/b/c' }))).status;
  expect(await status(page('noindex'))).toBe('not-measured');
  expect(await status(page('index'))).toBe('warn');
});

it.each([
  ['positions written as text', [step('1'), step('2')]],
  ['no address on the last item', [step(1), step(2, { item: undefined })]],
  ['a name inside item', [step(1, { ...none, item: { '@id': 'https://example.com/', name: 'Home' } }), step(2)]],
  ['items in another order', [step(3, { item: undefined }), step(1), step(2)]],
  ['no positions', [step(undefined), step(undefined)]],
  ['an item another node names', [step(1, { ...none, item: { '@id': '#home' } }), step(2)]],
  ['an item this page does not describe', [step(1, { ...none, item: { '@id': '#elsewhere' } }), step(2)]],
])('passes %s', async (_what, items) => {
  expect((await run(items, { '@type': 'WebPage', '@id': '#home', name: 'Home' })).status).toBe('pass');
});
