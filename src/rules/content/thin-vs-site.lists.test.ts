/** What sets the usual length of a page, and what is held to it */
import { describe, expect, it } from 'vitest';
import { createTestSite } from '../../testing/test-context.js';
import { thinVsSiteRule } from './thin-vs-site.js';
const words = (count: number): string => Array.from({ length: count }, (_, at) => `word${at}`).join(' ');
const page = (path: string, count: number, head = '') => ({
  url: `https://example.com${path}`,
  html: `<html><head>${head}</head><body><main><h1>Page</h1><p>${words(count)}</p></main></body></html>`,
});
const run = async (pages: Array<{ url: string; html: string }>) => {
  const { contexts } = await createTestSite(pages);
  return thinVsSiteRule.run(contexts.get(pages[0]!.url)!);
};
const written = ['/one', '/two', '/three', '/four'].map((path) => page(path, 700));

describe('content-thin-vs-site', () => {
  it('does not let search results and later pages of a list raise the norm', async () => {
    const results = Array.from({ length: 12 }, (_, at) => page(`/find?q=term${at}`, 9000));
    const later = Array.from({ length: 12 }, (_, at) => page(`/items?page=${at + 2}`, 9000));
    for (const lists of [results, later]) {
      const result = await run([page('/about', 600), ...written, ...lists]);
      expect(result.status).toBe('pass');
      expect(result.details).toMatchObject({ median: 701 });
    }
  });

  it('asks no more where the lists are the short ones', async () => {
    const lists = Array.from({ length: 6 }, (_, at) => page(`/tags/${at}`, 200));
    expect((await run([page('/about', 150), ...written, ...lists])).details).toMatchObject({ median: 201 });
  });

  it('compares a page about AI, whose address is also the code of a country', async () => {
    expect((await run([page('/ai', 60), ...written])).status).toBe('warn');
  });

  it('names no number of words to write', async () => {
    const result = await run([page('/about', 60), ...written]);
    expect(result.status).toBe('warn');
    expect(result.details?.recommendation).not.toMatch(/\d/);
  });

  it('does not hold a copy to the length of the page its canonical names', async () => {
    const copy = page('/support?article=5', 60, '<link rel="canonical" href="https://example.com/one">');
    expect(await run([copy, ...written])).toMatchObject({ reason: 'not-compared' });
  });

  it('still judges a page whose canonical differs in "www." alone', async () => {
    const [one, two] = ['one', 'about'].map((name) => page(`/${name}`, name === 'about' ? 60 : 700, `<link rel="canonical" href="https://www.example.com/${name}">`));
    expect((await run([two!, one!, ...written.slice(1)])).status).toBe('warn');
  });

  it('takes a section with later pages of its own for a list, and an article in parts for an article', async () => {
    const posts = ['a', 'b', 'c', 'd'].map((name) => page(`/blog/${name}`, 1200));
    const later = page('/blog/tools?page=2', 100);
    expect((await run([page('/blog/tools', 100), later, ...posts])).status).toBe('pass');
    const article = '<script type="application/ld+json">{"@context":"https://schema.org","@type":"Article","headline":"Tools"}</script>';
    expect((await run([page('/blog/tools', 100, article), later, ...posts])).status).toBe('warn');
  });

  it('does not judge an empty page that sends its reader on', async () => {
    const html = `<html><head><script>window.location.assign('/session?id=5');</script><noscript><meta http-equiv="refresh" content="0; url=/session?id=5"></noscript></head></html>`;
    expect(await run([{ url: 'https://example.com/withdrawal', html }, ...written])).toMatchObject({ reason: 'not-compared' });
  });

  it('counts the text of a box named sidebar that holds most of the page', async () => {
    const html = `<html><body><main><h1>Page</h1><div class="sidebar"><p>${words(600)}</p></div></main></body></html>`;
    expect((await run([{ url: 'https://example.com/bounty', html }, ...written])).status).toBe('pass');
  });
});
