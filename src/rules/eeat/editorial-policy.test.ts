import { expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { editorialPolicyRule } from './editorial-policy.js';

const article = '<html><head><meta property="og:type" content="article"><meta property="article:published_time" content="2026-01-02"><script type="application/ld+json">{"@type":"NewsArticle","headline":"New plant"}</script></head><body><main><h1>New plant</h1><time>2 January 2026</time><p>We open a plant.</p></main></body></html>';
const status = async (path: string) => (await editorialPolicyRule.run(createTestContext(article, { url: `https://www.example.com${path}` }))).status;

it('asks the press releases of a company for no editorial policy', async () => {
  for (const folder of ['/media/media-releases', '/en/press-releases/2026-12', '/basin-bulteni', '/de/pressemitteilungen', '/fr/communiques-de-presse']) {
    expect(await status(`${folder}/new-plant`), folder).toBe('pass');
  }
});

it('still asks the articles of a site for one', async () => {
  for (const path of ['/news/new-plant', '/blog/press-releases-explained', '/news/press-releases', '/blog/basin-bulteni-nasil-yazilir/ornek', '/media/new-plant']) expect(await status(path), path).toBe('warn');
});
