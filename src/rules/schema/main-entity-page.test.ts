import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { mainEntityPageRule } from './main-entity-page.js';

const PAGE = 'https://example.com/tr/help/metrics';
const judge = (jsonLd: unknown, { head = '', url = PAGE, links = [] as string[] } = {}) =>
  mainEntityPageRule.run(
    createTestContext(`<html><head>${head}<script type="application/ld+json">${JSON.stringify(jsonLd)}</script></head></html>`, {
      url,
      links: links.map((href) => ({ href, text: 'A', isInternal: true, isNoFollow: false })),
    })
  );
const article = (mainEntityOfPage: unknown, more = {}) => ({ '@context': 'https://schema.org', '@type': 'Article', mainEntityOfPage, ...more });

describe('schema-main-entity-page', () => {
  it('warns when the address lacks the language folder', async () => {
    const result = await judge(article({ '@type': 'WebPage', '@id': 'https://example.com/help/metrics' }));
    expect(result.status).toBe('warn');
    expect(result.message).toBe('mainEntityOfPage names another address than this page: https://example.com/help/metrics');
    expect(result.details?.expected).toBe(PAGE);
  });

  it('warns when the item gives the same wrong address as its url, on a page that does not link to it', async () => {
    expect((await judge(article('https://example.com/help/metrics', { url: 'https://example.com/help/metrics' }))).status).toBe('warn');
  });

  it.each([
    ['a plain URL', PAGE],
    ['a node', { '@type': 'WebPage', '@id': PAGE }],
    ['a node with a url', { '@type': 'WebPage', url: PAGE }],
    ['another form of the address', 'http://www.example.com/tr/help/metrics/?ref=a#main'],
    ['a relative address', '/tr/help/metrics'],
  ])('passes when it names this page as %s', async (_, value) => {
    expect((await judge(article(value))).status).toBe('pass');
  });

  it('passes when it names the canonical', async () => {
    const head = '<link rel="canonical" href="https://example.com/help/metrics">';
    expect((await judge(article('https://example.com/help/metrics'), { head })).status).toBe('pass');
  });

  it('reads @graph', async () => {
    expect((await judge({ '@graph': [article('https://example.com/other')] })).status).toBe('warn');
  });

  it('leaves out lists, items of another page, other sites and pages without it', async () => {
    const list = [article('https://example.com/a'), article('https://example.com/b')];
    expect((await judge(list)).status).toBe('not-measured');
    expect((await judge(article('https://example.com/a', { url: 'https://example.com/a' }), { links: ['https://example.com/a'] })).status).toBe('not-measured');
    expect((await judge({ '@type': 'ItemList', itemListElement: [article('https://example.com/a')] })).status).toBe('not-measured');
    expect((await judge(article(true))).status).toBe('not-measured');
    expect((await judge(article('https://other.example/a'))).status).toBe('pass');
  });
});
