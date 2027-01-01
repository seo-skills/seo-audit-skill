import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { schemaDriftRule } from './schema-drift.js';

const run = (body: string, ...nodes: object[]) =>
  schemaDriftRule.run(
    createTestContext(`<html><head><title>Page</title><script type="application/ld+json">${JSON.stringify({ '@graph': nodes })}</script></head><body><main>${body}</main></body></html>`, { url: 'https://example.com/post' })
  );

describe('geo-schema-drift: the same text written another way', () => {
  it.each([
    ['character references', 'BALİ&#8217;DE NE YENİR &#8211; YEMEKLER', '<h1>Bali’de ne yenir – yemekler</h1>'],
    ['another apostrophe', "Qu'est-ce que c'est", '<h1>Qu’est-ce que c’est</h1>'],
    ['a dotted capital', 'Hizmetlerimiz İçin Teklif', '<h1>HİZMETLERİMİZ İÇİN TEKLİF</h1>'],
    ['no space between two elements', 'PERFECT TOPSSeamless and light', '<p>PERFECT TOPS</p><p>Seamless and light</p>'],
  ])('knows %s', async (_, name, body) => {
    expect((await run(body, { '@type': 'Article', headline: name })).status).toBe('pass');
  });

  it('does not compare an empty value', async () => {
    expect((await run('<h1>Page</h1>', { '@type': 'Article', headline: 'Page', description: '  ' })).status).toBe('pass');
  });
});

describe('geo-schema-drift: whose name it is', () => {
  const own = { '@type': 'Article', '@id': 'https://example.com/post#article', headline: 'Page' };

  it.each([
    ['breadcrumbs', { '@type': 'BreadcrumbList', name: 'Breadcrumbs', description: 'The trail' }],
    ['a menu entry', { '@type': 'SiteNavigationElement', name: 'Get an offer' }],
    ['a list', { '@type': 'ItemList', name: 'Offers of the week' }],
    ['the parent page', { '@type': 'CollectionPage', '@id': 'https://example.com/posts', description: 'Everything about gardens and flowers' }],
    ['a person with another page', { '@type': 'Person', '@id': 'https://example.com/#ada', url: 'https://example.com/about', name: 'Ada Lovelace' }],
    ['the author of an embedded video', { '@type': 'VideoObject', name: 'Clip', author: { name: 'Grace Hopper' } }],
  ])('leaves out %s', async (_, node) => {
    expect((await run('<h1>Page</h1>', own, node)).status).toBe('pass');
  });

  it.each([
    ['the page’s own article', { '@type': 'Article', headline: 'Something else entirely' }],
    ['an article copied from a translation', { '@type': 'Article', '@id': 'https://example.com/tr/yazi', headline: 'Bambaşka yazılmış başlık' }],
    ['the person of a profile', { '@type': 'Person', name: 'Ada Lovelace' }],
  ])('still fails for %s', async (_, node) => {
    expect((await run('<h1>Page</h1>', node)).status).toBe('fail');
  });
});

describe('geo-schema-drift: one name in two places', () => {
  const ada = { '@type': 'Person', '@id': 'https://example.com/#ada', name: 'Ada Lovelace' };
  const article = (author: object, headline = 'Page') => ({ '@type': 'Article', headline, author });

  it('counts an author once who has a node of their own and is named in the article', async () => {
    const result = await run('<h1>Page</h1>', article({ '@id': ada['@id'], name: ada.name }), ada);
    expect(result).toMatchObject({ status: 'warn', message: expect.stringMatching(/^1 schema field says what the page does not show in these words: author\.name$/) });
    expect(result.details?.driftFields).toEqual([{ field: 'author.name', schemaValue: 'Ada Lovelace' }]);
  });

  it('still counts one text in two fields twice', async () => {
    const result = await run('<h1>Page</h1>', article({ '@type': 'Person', name: ada.name }, ada.name));
    expect(result.details?.driftFields).toEqual([{ field: 'name/headline', schemaValue: ada.name }, { field: 'author.name', schemaValue: ada.name }]);
  });

  it('still counts two authors, and still fails for the headline', async () => {
    const two = await run('<h1>Page</h1>', article({ '@id': ada['@id'], name: 'Grace Hopper' }), ada);
    expect(two.message).toMatch(/^2 schema fields say what the page does not show/);
    expect((await run('<h1>Page</h1>', article({ '@id': ada['@id'], name: ada.name }, 'Something else entirely'), ada)).status).toBe('fail');
  });
});
