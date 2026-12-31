import { describe, expect, it } from 'vitest';
import type { AuditContext, UrlInfo } from '../../types.js';
import { UrlService } from '../../net/url-service.js';
import { createTestContext } from '../../testing/test-context.js';
import { noindexInSitemapRule } from '../crawl/noindex-in-sitemap.js';
import { sitemapExistsRule } from './sitemap-exists.js';
import { sitemapValidRule } from './sitemap-valid.js';

/**
 * robots.txt says where a site's sitemap is; `/sitemap.xml` is the guess for a
 * site that names none, and can be an ordinary page answered with 200.
 */
const ORIGIN = 'https://example.com';
const DEFAULT = `${ORIGIN}/sitemap.xml`;
const NAMED = `${ORIGIN}/sitemap/sitemap.xml`;
const PAGE = '<!doctype html><html><head><title>Example</title></head><body></body></html>';
const XML = `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${ORIGIN}/a</loc></url></urlset>`;

/** Run both rules on a site of these files; `null` never answers, a number is a status, what is not listed is a 404 */
async function judge(files: Record<string, string | number | null>, extra: Partial<AuditContext> = {}) {
  const asked: string[] = [];
  const urls = new UrlService({ siteUrl: `${ORIGIN}/` });
  const answer = async (url: string): Promise<UrlInfo> => {
    asked.push(url);
    const file = files[url];
    const base = { url, headers: {}, contentType: null, contentLength: null, finalUrl: url, verdict: 'unknown' };
    if (file === null) return { ...base, status: 0, failure: 'timeout' } as UrlInfo;
    if (typeof file !== 'string') return { ...base, status: file ?? 404 } as UrlInfo;
    return { ...base, status: 200, bytes: new TextEncoder().encode(file) } as UrlInfo;
  };
  Object.assign(urls, { get: answer, status: answer, firstHop: answer });
  const context = createTestContext('<html></html>', { url: `${ORIGIN}/`, urls, ...extra });
  const valid = await sitemapValidRule.run(context);
  const askedByValid = asked.splice(0);
  const noindex = await noindexInSitemapRule.run(createTestContext('<meta name="robots" content="noindex">', { url: `${ORIGIN}/a`, urls, ...extra }));
  asked.length = 0;
  const exists = await sitemapExistsRule.run(context);
  return { valid, exists, noindex, askedByValid, askedByExists: asked };
}
const robots = (...sitemaps: string[]) => ({ [`${ORIGIN}/robots.txt`]: `User-agent: *\n${sitemaps.map((url) => `Sitemap: ${url}`).join('\n')}\n` });

describe('the sitemap robots.txt names', () => {
  it('is the one judged, not an ordinary page at /sitemap.xml', async () => {
    const { valid, exists, noindex, askedByValid, askedByExists } = await judge({ ...robots(NAMED), [NAMED]: XML, [DEFAULT]: PAGE });
    expect(noindex).toMatchObject({ status: 'fail', details: { sitemapUrl: NAMED } });
    expect(valid).toMatchObject({ status: 'pass', details: { url: NAMED, urlCount: 1 } });
    expect(exists).toMatchObject({ status: 'pass', details: { foundSitemaps: [NAMED] } });
    expect([...askedByValid, ...askedByExists]).not.toContain(DEFAULT);
  });

  it('costs no request when the audit has read it', async () => {
    const { valid, askedByValid } = await judge(
      { [DEFAULT]: PAGE },
      {
        robotsTxt: { url: `${ORIGIN}/robots.txt`, origin: ORIGIN, outcome: 'ok', status: 200, content: `Sitemap: ${ORIGIN}/gone.xml\nSitemap: ${NAMED}` },
        sitemapContent: XML,
        sitemapContentUrl: NAMED,
      }
    );
    expect(valid).toMatchObject({ status: 'pass', details: { url: NAMED } });
    expect(askedByValid).toEqual([]);
  });

  it('is judged on another host, and first of several', async () => {
    const other = 'https://cdn.example.net/s.xml';
    const { valid, exists } = await judge({ ...robots(other, NAMED), [other]: XML, [NAMED]: PAGE });
    expect(valid).toMatchObject({ status: 'pass', details: { url: other } });
    expect(exists.details?.foundSitemaps).toEqual([other]);
  });

  it('fails when it is no sitemap, whatever /sitemap.xml holds', async () => {
    const { valid } = await judge({ ...robots(NAMED), [NAMED]: PAGE, [DEFAULT]: XML });
    expect(valid).toMatchObject({ status: 'fail', details: { url: NAMED } });
  });

  it('gives way to /sitemap.xml when it is not there', async () => {
    const { valid, exists } = await judge({ ...robots(NAMED), [DEFAULT]: XML });
    expect(valid).toMatchObject({ status: 'pass', details: { url: DEFAULT } });
    expect(exists).toMatchObject({ status: 'pass', details: { foundSitemaps: [DEFAULT] } });
  });

  it('is found when robots.txt gives only its path', async () => {
    const { valid } = await judge({ ...robots('/sitemap/sitemap.xml # main'), [NAMED]: XML, [DEFAULT]: PAGE });
    expect(valid).toMatchObject({ status: 'pass', details: { url: NAMED } });
  });
});

describe('/sitemap.xml', () => {
  it('is judged when robots.txt names no sitemap', async () => {
    expect((await judge({ ...robots(), [DEFAULT]: XML })).valid.status).toBe('pass');
    expect((await judge({ ...robots(), [DEFAULT]: '<feed></feed>' })).valid.status).toBe('fail');
  });

  it('is no sitemap when it answers with a web page: every rule says so, and one reports it', async () => {
    for (const files of [{ [DEFAULT]: PAGE }, { ...robots(), [DEFAULT]: PAGE }, { ...robots(DEFAULT), [DEFAULT]: PAGE }]) {
      const { valid, exists, noindex } = await judge(files);
      expect(exists).toMatchObject({ status: 'fail', message: '/sitemap.xml answers with an HTML page, not a sitemap' });
      expect(valid).toMatchObject({ status: 'not-measured', reason: 'not-applicable' });
      expect(noindex).toMatchObject({ status: 'not-measured', reason: 'not-applicable' });
    }
  });

  it.each([[null], [503]])('is judged when robots.txt answers %s only if it is a sitemap', async (answer) => {
    const silent = { [`${ORIGIN}/robots.txt`]: answer };
    expect((await judge({ ...silent, [DEFAULT]: XML })).valid.status).toBe('pass');
    expect((await judge({ ...silent, [DEFAULT]: PAGE })).valid).toMatchObject({ status: 'not-measured', reason: 'could-not-verify' });
    const nothing = await judge(silent);
    expect(nothing.valid).toMatchObject({ status: 'not-measured', reason: 'could-not-verify' });
    expect(nothing.exists).toMatchObject({ status: 'not-measured', reason: 'could-not-verify' });
  });
});

describe('a sitemap the audit read', () => {
  const read = { sitemapDocuments: [{ url: DEFAULT, urlCount: 1, bytes: 200, isIndex: false }] };

  it('is there, whatever a later request is told, and is not asked for again', async () => {
    const { exists, askedByExists } = await judge({ [DEFAULT]: 403 }, read);
    expect(exists).toMatchObject({ status: 'pass', details: { foundSitemaps: [DEFAULT] } });
    expect(askedByExists).not.toContain(DEFAULT);
    expect((await judge({ ...robots(NAMED), [NAMED]: 403 }, { sitemapDocuments: [{ ...read.sitemapDocuments[0]!, url: NAMED }] })).exists.status).toBe('pass');
  });

  it('is asked for when the audit read none there: a 404 and a 403 are reported as before', async () => {
    expect((await judge({ [DEFAULT]: 404 })).exists.status).toBe('fail');
    expect((await judge({ [DEFAULT]: 403 })).exists.status).toBe('fail');
    // Reading another file says nothing of the one robots.txt names
    expect((await judge({ ...robots(NAMED), [NAMED]: 403, [DEFAULT]: 404 }, { sitemapDocuments: [{ ...read.sitemapDocuments[0]!, url: `${ORIGIN}/other.xml` }] })).exists.status).toBe('warn');
  });
});
