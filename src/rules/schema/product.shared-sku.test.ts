/** Variants of one product need an ID each */
import { expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { structuredDataProductRule } from './product.js';

const variant = (more: object) => ({ '@type': 'Product', name: 'Shoe', image: '/a.png', offers: { '@type': 'Offer', price: 5, priceCurrency: 'EUR' }, ...more });
const run = async (...hasVariant: object[]) =>
  structuredDataProductRule.run(createTestContext(`<script type="application/ld+json">${JSON.stringify({ '@type': 'ProductGroup', name: 'Shoe', hasVariant })}</script>`));

it.each([
  ['two sizes', [variant({ size: '39', sku: 'A1' }), variant({ size: '40', sku: 'A1' })]],
  ['sizes only the name tells', [variant({ name: 'Shoe / 39', color: 'Red', sku: 'A1' }), variant({ name: 'Shoe / 40', color: 'Red', sku: 'A1' })]],
  ['a GTIN on one of the two', [variant({ size: '39', sku: 'A1', gtin13: '1' }), variant({ size: '40', sku: 'A1' })]],
  ['one GTIN written in two lengths', [variant({ size: '39', sku: 'A1', gtin13: '0123' }), variant({ size: '40', sku: 'A1', gtin12: '123' })]],
  ['one MPN on both', [variant({ size: '39', sku: 'A1', mpn: 'M' }), variant({ size: '40', sku: 'A1', mpn: 'M' })]],
  ['one GTIN on both', [variant({ size: '39', sku: 'A1', gtin: '1' }), variant({ size: '40', sku: 'A1', gtin: '1' })]],
])('warns once about one sku on %s', async (_what, variants) => {
  const result = await run(...variants);
  expect(result.status).toBe('warn');
  expect(result.details!.warnings).toEqual(['variants share one sku (“A1”), give each its own sku or gtin']);
});

it.each([
  ['a GTIN for each', [variant({ size: '39', sku: 'A1', gtin13: '1' }), variant({ size: '40', sku: 'A1', gtin13: '2' })]],
  ['GTINs of two lengths', [variant({ size: '39', sku: 'A1', gtin13: '1' }), variant({ size: '40', sku: 'A1', gtin8: '2' })]],
  ['an ISBN for each', [variant({ size: 'S', sku: 'A1', isbn: '1' }), variant({ size: 'L', sku: 'A1', isbn: '2' })]],
  ['an MPN for each', [variant({ size: '39', sku: 'A1', mpn: 'M1' }), variant({ size: '40', sku: 'A1', mpn: 'M2' })]],
  ['a GTIN on those that share the sku', [variant({ size: '39', sku: 'A1', gtin: '1' }), variant({ size: '40', sku: 'A1', gtin: '2' }), variant({ size: '41', sku: 'A2' })]],
  ['no sku', [variant({ size: '39' }), variant({ size: '40' })]],
  ['a sku for each', [variant({ size: '39', sku: 'A1' }), variant({ size: '40', sku: 'A2' })]],
  ['one variant', [variant({ size: '39', sku: 'A1' })]],
  ['one variant written twice', [variant({ size: '39', sku: 'A1' }), variant({ size: '39', sku: 'A1', url: '/a' })]],
  ['one @id written twice', [variant({ '@id': '#a', size: '39', sku: 'A1' }), variant({ '@id': '#a', sku: 'A1' })]],
])('passes %s', async (_what, variants) => {
  expect((await run(...variants)).status).toBe('pass');
});
