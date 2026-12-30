import { describe, expect, it } from 'vitest';
import { createTestSite } from '../../testing/test-context.js';
import { napConsistencyRule } from './nap-consistency.js';

const verdict = async (...nodes: object[]) => {
  const { contexts } = await createTestSite(
    nodes.map((node, i) => ({
      url: `https://example.com/${i}`,
      html: `<html><head><script type="application/ld+json">${JSON.stringify({ '@type': 'LocalBusiness', name: 'Acme', ...node })}</script></head><body></body></html>`,
    }))
  );
  return (await napConsistencyRule.run([...contexts.values()][0]!)).status;
};
const at = (streetAddress: string, addressCountry: string) => ({ address: { streetAddress, addressCountry } });

describe('eeat-nap-consistency', () => {
  it.each([['US', 'USA'], ['United States', 'us'], ['Türkiye', 'TR'], ['UK', 'United Kingdom']])('reads %s and %s as one country', async (one, other) => {
    expect(await verdict(at('1 Main St', one), at('1 Main St', other))).toBe('pass');
  });

  it('takes two shops of one name with an @id each for two places', async () => {
    const shop = (id: string, street: string) => ({ '@id': `https://example.com/${id}#business`, ...at(street, 'US') });
    expect(await verdict(shop('a', '1 Main St'), shop('a', '1 Main St'), shop('b', '2 Side St'))).toBe('pass');
    expect(await verdict(shop('a', '1 Main St'), shop('a', '2 Side St'))).toBe('warn');
  });

  it('still warns for one organization with two addresses, whose @id a template builds on every page', async () => {
    expect(await verdict(at('1 Main St', 'US'), at('2 Side St', 'US'))).toBe('warn');
    expect(await verdict({ '@id': 'https://example.com/0#organization', ...at('1 Main St', 'US') }, { '@id': 'https://example.com/1#organization', ...at('2 Side St', 'US') })).toBe('warn');
  });
});
