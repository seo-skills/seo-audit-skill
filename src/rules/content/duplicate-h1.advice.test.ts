/** What to do about a shared H1 depends on why it is shared */
import { describe, expect, it } from 'vitest';
import { createTestSite } from '../../testing/test-context.js';
import { duplicateH1Rule } from './duplicate-h1.js';
const page = (body: string, lang = 'en') => `<html lang="${lang}"><body>${body}</body></html>`;
const first = async (pages: Array<{ url: string; html: string }>) => {
  const { contexts } = await createTestSite(pages);
  return duplicateH1Rule.run(contexts.get(pages[0]!.url)!);
};

describe('content-duplicate-h1', () => {
  it('names the other H1 of a page whose first is the logo', async () => {
    const result = await first([
      { url: 'https://example.com/one', html: page('<h1>Example Shop</h1><h1>Red shoes</h1><p>About red shoes</p>') },
      { url: 'https://example.com/two', html: page('<h1>Example Shop</h1><h1>Blue shoes</h1><p>About blue shoes</p>') },
    ]);
    expect(result.message).toContain('The first H1 of this page, "Example Shop", is identical to that of 1 other crawled page');
    expect(result.details).toMatchObject({ otherH1: 'Red shoes' });
  });

  it('asks for a redirect or a canonical where the addresses show one page', async () => {
    const html = page('<h1>Red shoes</h1><p>All about red shoes, in every size we have in the shop today.</p>');
    const result = await first([{ url: 'https://example.com/shoes', html }, { url: 'https://example.com/shoes.html', html }]);
    expect(result.details?.recommendation).toContain('canonical');
  });

  it('asks for a unique H1 where the pages differ', async () => {
    const result = await first([
      { url: 'https://example.com/one', html: page('<h1>Shoes</h1><p>About red shoes</p>') },
      { url: 'https://example.com/two', html: page('<h1>Shoes</h1><p>About blue shoes</p>') },
    ]);
    expect(result.message).toContain("This page's H1 is identical");
    expect(result.details?.recommendation).toContain('unique H1');
  });
});
