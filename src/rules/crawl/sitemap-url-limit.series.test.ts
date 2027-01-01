import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { sitemapUrlLimitRule } from './sitemap-url-limit.js';

const files = (counts: Record<string, number>) =>
  createTestContext('<html></html>', {
    sitemapContent: '<urlset/>',
    sitemapDocuments: Object.entries(counts).map(([name, urlCount]) => ({ url: `https://shop.test/${name}`, urlCount, bytes: 1000, isIndex: false })),
  });
const status = async (counts: Record<string, number>) => (await sitemapUrlLimitRule.run(files(counts))).status;

describe('a full sitemap that goes on in the next file', () => {
  it('is split as it should be', async () => {
    expect(await status({ 'products.xml': 50_000, 'products1.xml': 50_000, 'products2.xml': 1200 })).toBe('pass');
  });

  it('is told when no file of its series has room', async () => {
    expect(await status({ 'products.xml': 50_000 })).toBe('warn');
    expect(await status({ 'products-1.xml': 50_000, 'products-2.xml': 50_000 })).toBe('warn');
    expect(await status({ 'products.xml': 50_000, 'pages.xml': 12 })).toBe('warn');
  });

  it('FIXED is not known to end there while files of the index were not read', async () => {
    const run = (counts: Record<string, number>, sitemapSkippedCount: number) => sitemapUrlLimitRule.run({ ...files(counts), sitemapSkippedCount });
    expect(await run({ 'products-1.xml': 50_000 }, 28)).toMatchObject({ status: 'not-measured', reason: 'could-not-verify', message: expect.stringContaining('28 more sitemaps') });
    expect((await run({ 'products-1.xml': 50_000 }, 0)).status).toBe('warn');
    expect((await run({ 'products-1.xml': 50_001 }, 28)).status).toBe('fail');
    expect((await run({ 'products-1.xml': 45_000 }, 28)).status).toBe('warn');
    expect((await run({ 'products-1.xml': 50_000, 'products-2.xml': 10 }, 28)).status).toBe('pass');
  });

  it('is told while it only comes near the limit, and over it', async () => {
    expect(await status({ 'products-1.xml': 45_000, 'products-2.xml': 10 })).toBe('warn');
    expect(await status({ 'products-1.xml': 50_001, 'products-2.xml': 10 })).toBe('fail');
  });
});
