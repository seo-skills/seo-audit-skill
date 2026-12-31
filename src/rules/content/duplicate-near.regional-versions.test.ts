/** Versions of a page for other regions of its language may read the same; an untranslated version may not */
import { describe, expect, it } from 'vitest';
import { createTestSite } from '../../testing/test-context.js';
import { findNearDuplicates, NEAREST_KEPT, shingleText } from '../../site/near-duplicates.js';
import { duplicateNearRule } from './duplicate-near.js';

const HOST = 'https://example.com';
const prose = (count: number, from = 0): string => Array.from({ length: count }, (_, i) => `word${i + from}`).join(' ');
const page = (path: string, lang: string, to: Record<string, string>, text = prose(200)) => ({
  url: HOST + path,
  html: `<html lang="${lang}"><head>${Object.entries(to).map(([code, href]) => `<link rel="alternate" hreflang="${code}" href="${HOST}${href}">`).join('')}</head><body><main><h1>T</h1><p>${text}</p></main></body></html>`,
});
const near = async (pages: ReturnType<typeof page>[]) => duplicateNearRule.run((await createTestSite(pages)).contexts.get(pages[0]!.url)!);

describe('content-duplicate-near on regional versions', () => {
  const regions = { 'en-GB': '/gb', 'en-US': '/us', 'x-default': '/us' };

  it('passes two regions of one language that read the same, and lists them', async () => {
    const result = await near([page('/gb', 'en-GB', regions), page('/us', 'en-US', regions)]);
    expect(result).toMatchObject({ status: 'pass', details: { similarCount: 0, similarUrls: [], similarities: [], regionalVersions: [`${HOST}/us`] } });
    expect((await near([page('/a', 'en', { en: '/a', 'en-sg': '/sg' }), page('/sg', 'en', { en: '/a', 'en-sg': '/sg' })])).status).toBe('pass');
  });

  it('still names another page that is as similar', async () => {
    const result = await near([page('/gb', 'en-GB', regions), page('/us', 'en-US', regions), page('/copy', 'en', {}, `${prose(195)} and five words of its own`)]);
    expect(result.status).toBe('fail');
    expect(result.details).toMatchObject({ mostSimilarUrl: `${HOST}/copy`, similarUrls: [`${HOST}/copy`], similarCount: 1, regionalVersions: [`${HOST}/us`] });
  });

  it.each([
    ['a page in English that is called Portuguese', 'en', { en: '/a', pt: '/b' }, 'en'],
    ['a page in English that is called Basque, meant as Europe', 'en', { 'en-us': '/a', eu: '/b' }, 'en'],
    ['a translation that was not made', 'en', { en: '/a', de: '/b' }, 'de'],
    ['one language in two scripts', 'zh-CN', { 'zh-CN': '/a', 'zh-TW': '/b' }, 'zh-TW'],
    ['one page that is given two languages', 'en', { en: '/a', 'en-GB': '/b', fr: '/b' }, 'en'],
    ['no hreflang', 'en-GB', {}, 'en-US'],
  ])('still fails %s', async (_what, lang, to, other) => {
    expect((await near([page('/a', lang, to), page('/b', other, to)])).status).toBe('fail');
  });
});

describe('findNearDuplicates with versions', () => {
  it('fills the list of the closest pages up past the versions it leaves out', () => {
    const at = (name: string) => `${HOST}/${name}`;
    const versions = Array.from({ length: NEAREST_KEPT + 5 }, (_, i) => at(`a${String(i).padStart(2, '0')}`));
    const base = prose(200);
    const pages = [
      { url: at('own'), shingles: shingleText(base), versions: new Set([...versions, at('far')]) },
      ...versions.map((url) => ({ url, shingles: shingleText(base), versions: new Set([at('own')]) })),
      { url: at('twin'), shingles: shingleText(base) },
      { url: at('near'), shingles: shingleText(`${base} one more`) },
      { url: at('far'), shingles: shingleText(prose(200, 5000)), versions: new Set([at('own')]) },
    ];
    const result = findNearDuplicates(pages, 0.6);
    if (result.kind !== 'compared') throw new Error('expected a comparison');
    const own = result.similar.get(at('own'))!;
    expect(own.nearest.map((p) => p.url)).toEqual([at('twin'), at('near')]);
    // The version that does not read the same is not among them
    expect(own).toMatchObject({ count: 2, versions });
  });
});
