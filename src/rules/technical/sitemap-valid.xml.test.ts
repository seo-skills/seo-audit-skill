/** A sitemap that no XML parser reads, or with entries that name no page, is not called valid */
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { sitemapValidRule } from './sitemap-valid.js';

const ORIGIN = 'https://example.com';
const urlset = (body: string) => `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${body}</urlset>`;

const judged = (sitemapContent: string) =>
  sitemapValidRule.run(
    createTestContext('', {
      url: `${ORIGIN}/`,
      robotsTxt: { url: `${ORIGIN}/robots.txt`, origin: ORIGIN, status: 404, outcome: 'absent' } as never,
      sitemapContent,
      sitemapContentUrl: `${ORIGIN}/sitemap.xml`,
    })
  );
const issuesOf = async (body: string) => (await judged(urlset(body))).details?.['issues'];

describe('technical-sitemap-valid', () => {
  it('warns of an "&" that is not escaped', async () => {
    const result = await judged(urlset(`<url><loc>${ORIGIN}/?a=1&b=2</loc></url>`));
    expect(result.status).toBe('warn');
    expect(result.details?.['issues']).toEqual([`1 "&" is not escaped as &amp;, so the file is not valid XML: ${ORIGIN}/?a=1&b=2`]);
  });

  it('takes an "&" that XML allows for one', async () => {
    const allowed = `<url><loc>${ORIGIN}/?a=1&amp;b=2&#38;c&#x26;d</loc></url><url><loc><![CDATA[${ORIGIN}/?a=1&b=2]]></loc></url><!-- a & b -->`;
    expect((await judged(urlset(allowed))).status).toBe('pass');
  });

  it('warns of an entry without <loc>, and of one that is not closed', async () => {
    expect(await issuesOf(`<url><loc>${ORIGIN}/</loc></url><url><lastmod>2026-01-01</lastmod></url><url/>`)).toEqual(['2 <url> entries have no <loc>']);
    expect(await issuesOf(`<url><loc>${ORIGIN}/</loc></url><url><loc>${ORIGIN}/a</loc>`)).toEqual(['2 <url> tags are opened and 1 closed']);
  });

  it('reads an index the same way', async () => {
    const index = `<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><sitemap><loc>${ORIGIN}/a.xml</loc></sitemap><sitemap><lastmod>2026-01-01</lastmod></sitemap></sitemapindex>`;
    expect((await judged(index)).details?.['issues']).toEqual(['1 <sitemap> entry has no <loc>']);
  });
});
