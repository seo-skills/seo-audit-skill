/**
 * Every rule that asks whether a page is noindex reads the directives as Google
 * does: `none`, a second tag, and nothing that is addressed to another crawler.
 */
import { describe, expect, it } from 'vitest';
import type { AuditContext } from '../types.js';
import { createTestContext } from '../testing/test-context.js';
import { noindexSources } from '../pages/indexability.js';
import './loader.js';
import { getRuleById } from './registry.js';

const ORIGIN = 'https://example.com';

/** A page every one of these rules has something to say about once it is noindex */
function page({ metas = [], header }: { metas?: Array<[name: string, content: string]>; header?: string }): AuditContext {
  const html = `<html><head>${metas.map(([name, content]) => `<meta name="${name}" content="${content}">`).join('')}
    <link rel="canonical" href="${ORIGIN}/other"><link rel="next" href="${ORIGIN}/a?page=2">
    <link rel="alternate" hreflang="de" href="${ORIGIN}/de">
    <script type="application/ld+json">{"@type":"Product","name":"x"}</script></head><body></body></html>`;
  return createTestContext(html, {
    url: `${ORIGIN}/a`,
    headers: header === undefined ? {} : { 'x-robots-tag': header },
    robotsTxtContent: 'User-agent: *\nDisallow: /a',
    robotsTxt: { url: `${ORIGIN}/robots.txt`, origin: ORIGIN, status: 404, outcome: 'absent' } as AuditContext['robotsTxt'],
    sitemapContent: `<urlset><url><loc>${ORIGIN}/a</loc></url></urlset>`,
    sitemapContentUrl: `${ORIGIN}/sitemap.xml`,
  });
}

/** Whether the rule took the page for noindex */
const SEES: Record<string, (context: AuditContext) => Promise<boolean>> = {
  'core-canonical-to-noindex': async (context) => (await run('core-canonical-to-noindex', context)).status === 'warn',
  'crawl-noindex-in-sitemap': async (context) => (await run('crawl-noindex-in-sitemap', context)).status === 'fail',
  'crawl-pagination-noindex': async (context) => (await run('crawl-pagination-noindex', context)).status === 'warn',
  'crawl-schema-noindex-conflict': async (context) => (await run('crawl-schema-noindex-conflict', context)).status === 'fail',
  'crawl-indexability-conflict': async (context) => (await run('crawl-indexability-conflict', context)).details?.['hasNoindex'] === true,
  'i18n-hreflang-to-noindex': async (context) => (await run('i18n-hreflang-to-noindex', context)).status === 'fail',
};
const run = async (id: string, context: AuditContext) => getRuleById(id)!.run(context);

describe.each(Object.keys(SEES))('%s', (id) => {
  it.each([
    ['a robots tag', { metas: [['robots', 'noindex']] }],
    ['a googlebot tag', { metas: [['googlebot', 'NOINDEX, follow']] }],
    ['none', { metas: [['robots', 'none']] }],
    ['a second tag', { metas: [['robots', 'max-image-preview:large'], ['robots', 'noindex']] }],
    ['the header', { header: 'noindex' }],
    ['the header for googlebot', { header: 'otherbot: nofollow, googlebot: none' }],
  ] as Array<[string, Parameters<typeof page>[0]]>)('sees noindex in %s', async (_, signals) => {
    expect(await SEES[id](page(signals))).toBe(true);
  });

  it.each([
    ['a header for another crawler', { header: 'otherbot: noindex, nofollow' }],
    ['a tag for another crawler', { metas: [['otherbot', 'noindex']] }],
    ['a tag that allows it', { metas: [['robots', 'index, follow']] }],
    ['the value of a preview limit', { metas: [['robots', 'max-image-preview: none, max-snippet : -1']] }],
  ] as Array<[string, Parameters<typeof page>[0]]>)('takes %s for none', async (_, signals) => {
    expect(await SEES[id](page(signals))).toBe(false);
  });
});

describe('noindexSources', () => {
  it('names each place once', () => {
    expect(noindexSources(page({ metas: [['robots', 'noindex'], ['robots', 'none'], ['googlebot', 'noindex']], header: 'noindex' }))).toEqual([
      'meta[name="robots" i]',
      'meta[name="googlebot" i]',
      'X-Robots-Tag header',
    ]);
  });
});

describe('core-nosnippet', () => {
  const judged = (signals: Parameters<typeof page>[0]) => run('core-nosnippet', page(signals));

  it('leaves a directive for another crawler alone', async () => {
    expect((await judged({ header: 'otherbot: nosnippet' })).status).toBe('pass');
    expect((await judged({ header: 'otherbot: noarchive, max-snippet:0' })).status).toBe('pass');
  });

  it('sees one for every crawler or for Google', async () => {
    expect((await judged({ header: 'googlebot: nosnippet' })).message).toContain('X-Robots-Tag header contains "nosnippet"');
    expect((await judged({ header: 'max-snippet:0' })).message).toContain('X-Robots-Tag header contains "max-snippet:0"');
    expect((await judged({ metas: [['robots', 'index'], ['googlebot', 'nosnippet']] })).message).toBe('Page blocks search snippets: Meta googlebot contains "nosnippet"');
  });
});
