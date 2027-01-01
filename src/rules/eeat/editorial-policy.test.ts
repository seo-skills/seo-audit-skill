import { expect, it } from 'vitest';
import { createTestContext, createTestSite } from '../../testing/test-context.js';
import { editorialPolicyRule } from './editorial-policy.js';

const page = (type: string, publisher = '') => `<html><head><meta property="og:type" content="article"><meta property="article:published_time" content="2026-01-02"><script type="application/ld+json">{"@type":"${type}","headline":"New plant"${publisher}}</script></head><body><main><h1>New plant</h1><time>2 January 2026</time><p>We open a plant.</p></main></body></html>`;
const NEWSPAPER = page('NewsArticle', ',"publisher":{"@type":"NewsMediaOrganization","name":"The Example"}');
const status = async (path: string, html = NEWSPAPER) => (await editorialPolicyRule.run(createTestContext(html, { url: `https://www.example.com${path}` }))).status;
/** The verdict on the first page of a crawl */
const ofSite = async (...html: string[]) => {
  const { contexts } = await createTestSite(html.map((text, i) => ({ url: `https://www.example.com/news/story-${i}`, html: text })));
  return editorialPolicyRule.run([...contexts.values()][0]!);
};
const SHOP = '<html><body><h1>A chair</h1></body></html>';

it('asks the press releases of a company for no editorial policy', async () => {
  for (const folder of ['/media/media-releases', '/en/press-releases/2026-12', '/basin-bulteni', '/de/pressemitteilungen', '/fr/communiques-de-presse']) {
    expect(await status(`${folder}/new-plant`), folder).toBe('not-measured');
  }
});

it('still asks the articles of a news site for one', async () => {
  for (const path of ['/news/new-plant', '/blog/press-releases-explained', '/news/press-releases', '/blog/basin-bulteni-nasil-yazilir/ornek', '/media/new-plant']) expect(await status(path), path).toBe('warn');
});

it('asks no article of a site that does not say it is a publication', async () => {
  expect(await status('/news/new-plant', page('NewsArticle'))).toBe('not-measured');
  expect(await status('/news/new-plant', page('NewsArticle', ',"publisher":{"@type":"Organization","name":"The Example"}'))).toBe('not-measured');
});

it('takes a site for a publication when most of its pages are stories', async () => {
  const story = page('BlogPosting');
  expect((await ofSite(story, story, SHOP)).status).toBe('warn');
  // The blog of a shop, and as many of one as of the other
  expect(await ofSite(story, SHOP, SHOP)).toMatchObject({ status: 'not-measured', reason: 'not-applicable' });
  expect((await ofSite(story, SHOP)).status).toBe('not-measured');
  // One page that names the newspaper speaks for the others
  expect((await ofSite(story, SHOP, NEWSPAPER, SHOP)).status).toBe('warn');
});
