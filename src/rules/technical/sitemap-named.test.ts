import { describe, expect, it, vi } from 'vitest';
import { applySitemapData } from '../../audit/page-context.js';
import { fetchSitemap } from '../../crawler/sitemap.js';
import type { AuditContext, UrlInfo } from '../../types.js';
import { namedBy } from '../../audit/site-findings.js';
import { CUT_OFF, DAMAGED_GZIP, NESTED_INDEX } from '../../shared/sitemap-faults.js';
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
    // The guess helps this audit; a search engine reads the address it is given
    expect(exists).toMatchObject({ status: 'warn', message: `robots.txt names a sitemap that is not served: ${NAMED} (HTTP 404)`, details: { foundSitemaps: [DEFAULT], missing: [{ url: NAMED, statusCode: 404 }] } });
  });

  it('is found when robots.txt gives only its path', async () => {
    const { valid } = await judge({ ...robots('/sitemap/sitemap.xml # main'), [NAMED]: XML, [DEFAULT]: PAGE });
    expect(valid).toMatchObject({ status: 'pass', details: { url: NAMED } });
  });
});

describe('one of several', () => {
  const OTHER = `${ORIGIN}/other.xml`;
  const CHILD = `${ORIGIN}/child.xml`;
  /** With what a run reads first, as the crawl gives it to every page */
  async function run(files: Record<string, string | number | null>, names: string[], encoding: BufferEncoding = 'utf8') {
    vi.stubGlobal('fetch', async (url: string | URL) => {
      const file = files[String(url)];
      return typeof file === 'string' ? new Response(Buffer.from(file, encoding)) : new Response('', { status: file ?? 404 });
    });
    const sitemap = await fetchSitemap(`${ORIGIN}/`, names.map((url) => `Sitemap: ${url}`).join('\n'));
    vi.unstubAllGlobals();
    const context = {} as AuditContext;
    applySitemapData(context, sitemap);
    return judge({ ...robots(...names), ...files }, context);
  }

  it('that is not there is named, wherever it stands in robots.txt', async () => {
    for (const names of [[NAMED, OTHER], [OTHER, NAMED]]) {
      const { valid, exists } = await run({ [NAMED]: XML }, names);
      expect(exists).toMatchObject({ status: 'warn', details: { foundSitemaps: [NAMED], missing: [{ url: OTHER, statusCode: 404 }] } });
      expect(exists.message).toContain(OTHER);
      expect(valid.status).toBe('pass');
    }
  });

  it('that gave no answer is not called missing, and hides none that is', async () => {
    expect((await run({ [NAMED]: XML, [OTHER]: 503 }, [NAMED, OTHER])).exists.status).toBe('pass');
    expect((await run({ [NAMED]: 503 }, [NAMED, OTHER])).exists).toMatchObject({ status: 'warn', details: { missing: [{ url: OTHER }] } });
  });

  it.each([
    ['breaks off', XML.slice(0, -20), 'warn', 'breaks off'],
    ['breaks off in an entry', '<urlset><url>', 'warn', 'breaks off'],
    ['is no sitemap', 'hello there', 'warn', 'neither XML'],
    ['is a web page', PAGE, 'fail', 'a web page answers there'],
  ])('that %s is named beside the one judged', async (_, body, status, why) => {
    const { valid } = await run({ [NAMED]: XML, [OTHER]: body }, [NAMED, OTHER]);
    expect(valid.status).toBe(status);
    expect(valid.message).toContain(OTHER);
    expect(valid.message).toContain(why);
  });

  it('that is a damaged gzip file is named', async () => {
    const { valid } = await run({ [NAMED]: XML, [OTHER]: '\u001f\u008bnot gzip' }, [NAMED, OTHER], 'latin1');
    expect(valid).toMatchObject({ status: 'warn', details: { broken: [{ url: OTHER, problem: DAMAGED_GZIP }] } });
  });

  it('is named once when it is the one judged', async () => {
    const { valid } = await run({ [NAMED]: XML.slice(0, -20) }, [NAMED]);
    expect(valid.status).toBe('warn');
    expect(valid.details).not.toHaveProperty('broken');
  });

  it('is empty when its root closes itself, and does not break off', async () => {
    const { valid } = await run({ [NAMED]: XML, [OTHER]: '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"/>' }, [NAMED, OTHER]);
    expect(valid.status).toBe('pass');
  });

  it('is what Compare names for the site', async () => {
    const { valid, exists } = await run({ [NAMED]: XML, [OTHER]: XML.slice(0, -20) }, [NAMED, OTHER, CHILD]);
    expect(namedBy('technical-sitemap-valid', valid.details)).toEqual([{ value: OTHER, note: CUT_OFF }]);
    expect(namedBy('technical-sitemap-exists', exists.details)).toEqual([{ value: CHILD, note: 'answers 404' }]);
  });

  it('may be listed by an index', async () => {
    const index = `<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><sitemap><loc>${CHILD}</loc></sitemap></sitemapindex>`;
    expect((await run({ [NAMED]: index }, [NAMED])).exists).toMatchObject({ status: 'warn', message: `A sitemap index names a sitemap that is not served: ${CHILD} (HTTP 404)` });
    expect((await run({ [NAMED]: index, [CHILD]: XML.slice(0, -20) }, [NAMED])).valid).toMatchObject({ status: 'warn', details: { broken: [{ url: CHILD }] } });
    expect((await run({ [NAMED]: index, [CHILD]: XML }, [NAMED])).exists.status).toBe('pass');
  });

  it('is an index that an index lists: that is said, and not that it is no index', async () => {
    const list = (url: string) => `<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><sitemap><loc>${url}</loc></sitemap></sitemapindex>`;
    const files = { [NAMED]: list(OTHER), [OTHER]: list(CHILD), [CHILD]: XML };
    const { valid } = await run(files, [NAMED]);
    expect(valid).toMatchObject({ status: 'warn', details: { broken: [{ url: OTHER, problem: NESTED_INDEX }] } });
    expect(valid.message).not.toContain('neither XML');
    // Named by robots.txt as well, it is read as any other
    expect((await run(files, [NAMED, OTHER])).valid.status).toBe('pass');
  });

  it('that robots.txt names by its path is read as well', async () => {
    const { valid } = await run({ [NAMED]: XML, [OTHER]: XML.slice(0, -20) }, [NAMED, '/other.xml']);
    expect(valid).toMatchObject({ status: 'warn', details: { broken: [{ url: OTHER, problem: CUT_OFF }] } });
  });

  it('that is refused to this audit is not measured: neither missing nor broken', async () => {
    const list = (...urls: string[]) => `<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map((url) => `<sitemap><loc>${url}</loc></sitemap>`).join('')}</sitemapindex>`;
    const { valid, exists } = await run({ [NAMED]: list(CHILD), [CHILD]: 403 }, [NAMED]);
    expect(valid.status).toBe('pass');
    expect(exists).toMatchObject({ status: 'not-measured', reason: 'could-not-verify', message: `Not checked: a sitemap that a sitemap index names could not be read: ${CHILD} (HTTP 403)` });
    // Beside one that is certainly missing it is still named, apart
    const both = (await run({ [NAMED]: list(CHILD, OTHER), [CHILD]: 403 }, [NAMED])).exists;
    expect(both).toMatchObject({ status: 'warn', details: { missing: [{ url: OTHER }], refused: [{ url: CHILD }] } });
    expect(both.message).toContain(`could not be read: ${CHILD} (HTTP 403)`);
    for (const passing of [429, 503]) expect((await run({ [NAMED]: list(CHILD), [CHILD]: passing }, [NAMED])).exists.status).toBe('pass');
  });

  it('is empty and whole: that is said as such', async () => {
    const { valid } = await run({ [NAMED]: '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>' }, [NAMED]);
    expect(valid).toMatchObject({ status: 'fail', message: 'Sitemap is empty: it lists no URLs' });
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
