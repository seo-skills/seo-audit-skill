/** Titles end alike within a language, and within a section */
import { describe, expect, it } from 'vitest';
import { createTestSite } from '../../testing/test-context.js';
import { titlePatternRule } from './title-pattern.js';
const page = (path: string, title: string, lang = 'en') => ({
  url: `https://example.com${path}`,
  html: `<html lang="${lang}"><head><title>${title}</title></head><body><p>${path}</p></body></html>`,
});
const run = async (pages: Array<{ url: string; html: string }>) => {
  const { contexts } = await createTestSite(pages);
  return titlePatternRule.run(contexts.get(pages[0]!.url)!);
};
const english = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'].map((name) => page(`/${name}`, `Page ${name} | Example Foundation`));

describe('content-title-pattern', () => {
  it('asks a German title for the ending of the German titles', async () => {
    const german = ['a', 'b', 'c', 'd'].map((name) => page(`/de/${name}`, `Seite ${name} | Beispiel Stiftung`, 'de'));
    expect((await run([...german, ...english])).status).toBe('pass');
    expect((await run([page('/de/x', 'Seite x', 'de'), ...german, ...english])).message).toContain('beispiel stiftung');
  });

  it("does not take the site's name with a letter missing for the ending of a language", async () => {
    const site = Array.from({ length: 9 }, (_, at) => page(`/${at}`, `Page ${at} | Example`));
    const french = Array.from({ length: 5 }, (_, at) => page(`/fr/${at}`, `Guide ${at} | Exmple`, 'fr'));
    expect((await run([...french, ...site])).message).toContain('"example"');
  });

  it('asks the ending of a podcast of its episodes alone', async () => {
    const episodes = Array.from({ length: 9 }, (_, at) => page(`/podcast/${at}`, `Episode ${at} | Example Talks`));
    expect((await run([page('/about', 'About us'), ...episodes])).status).toBe('pass');
    expect((await run([page('/podcast/x', 'Episode x'), page('/about', 'About us'), ...episodes])).message).toContain('the /podcast/ suffix');
  });

  it.each([
    ['Deniz Çiçek', 'DENİZ ÇİÇEK', 'deniz çiçek'],
    ['Yalı Kitap', 'YALI KİTAP', 'yalı kitap'],
  ])('takes %s and %s for one name', async (small, capitals, shown) => {
    const site = Array.from({ length: 9 }, (_, at) => page(`/${at}`, `Ürün ${at} - ${capitals}`, 'tr'));
    expect((await run([page('/x', `Ürün - ${small}`, 'tr'), ...site])).status).toBe('pass');
    expect((await run([page('/x', 'Ürün', 'tr'), page('/y', `Çay - ${small}`, 'tr'), ...site])).message).toContain(`"${shown}"`);
  });
});

describe('a section that leaves the name out of its titles', () => {
  const page = (path: string, title: string) => ({ url: `https://example.com${path}`, html: `<html lang="en"><head><title>${title}</title></head><body><p>Text</p></body></html>` });
  const products = Array.from({ length: 12 }, (_, n) => page(`/product-${n}`, `Product ${n} | Example`));
  const status = async (posts: ReturnType<typeof page>[]) => {
    const { contexts } = await createTestSite([...products, ...posts]);
    return (await titlePatternRule.run(contexts.get('https://example.com/blog/post-0')!)).status;
  };
  it('has a template of its own', async () => {
    expect(await status(Array.from({ length: 5 }, (_, n) => page(`/blog/post-${n}`, `Post ${n}`)))).toBe('pass');
  });
  it('still names the one post that drops it', async () => {
    expect(await status(Array.from({ length: 5 }, (_, n) => page(`/blog/post-${n}`, n === 0 ? 'Post 0' : `Post ${n} | Example`)))).toBe('warn');
  });
});
