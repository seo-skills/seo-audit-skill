import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AuditContext } from '../../types.js';
import { UrlService } from '../../net/url-service.js';
import { createTestContext } from '../../testing/test-context.js';
import '../loader.js';
import { getRuleById } from '../registry.js';

/** Answers that only look like a fault of the site, each beside the closest real one */
afterEach(() => vi.unstubAllGlobals());

type Route = { status?: number; body?: string; headers?: Record<string, string>; redirected?: string };
const asked: string[] = [];

/** Answers by URL, or by the function; anything else is a 404 */
function serve(routes: Record<string, Route> | ((url: string) => Route | undefined)): void {
  asked.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
    const url = String(input);
    asked.push(url);
    const route = typeof routes === 'function' ? routes(url) : routes[url];
    return new Response(route?.body ?? '', { status: route?.status ?? (route ? 200 : 404), headers: { 'content-type': 'text/plain', ...route?.headers } });
  }));
}

const run = async (rule: string, extra: Partial<AuditContext> = {}, html = '<html></html>') =>
  getRuleById(rule)!.run(createTestContext(html, { url: 'https://example.com/', ...extra }));

const CHALLENGE = '<script>window.gokuProps = {"key":"k"};</script><script src="https://a.token.awswaf.com/a/b/challenge.js"></script>';

describe('technical-404-page', () => {
  const answer = (route: Route, again = route) => serve((url) => (url.endsWith('-2') ? again : route));

  it('asks a second time after a server error, and does not judge one that stays', async () => {
    answer({ status: 502 });
    const urls = new UrlService({ siteUrl: 'https://example.com/' });
    const result = await run('technical-404-page', { urls });
    expect(result).toMatchObject({ status: 'not-measured', reason: 'could-not-verify' });
    expect(result.message).toContain('HTTP 502, twice');
    const requests = asked.length;
    await run('technical-404-page', { urls });
    expect(asked).toHaveLength(requests);
    answer({ status: 500 });
    expect(await run('technical-404-page')).toMatchObject({ status: 'warn', message: 'Non-existent page returned 500 instead of 404' });
    answer({ status: 502 }, { status: 200, body: 'Home' });
    expect((await run('technical-404-page')).message).toBe('Non-existent page returned 200 instead of 404 (soft 404 issue)');
  });

  it('does not judge a bot protection page', async () => {
    answer({ status: 202, body: CHALLENGE });
    expect(await run('technical-404-page')).toMatchObject({ status: 'not-measured', details: { botProtection: true } });
    answer({ status: 202, body: 'Accepted' });
    expect((await run('technical-404-page')).status).toBe('warn');
  });

  it("calls a page the server's own only when it is", async () => {
    answer({ status: 404, body: '<h1>404 Not Found</h1><hr><center>nginx</center>' });
    expect(await run('technical-404-page')).toMatchObject({ status: 'fail', message: '404 page appears to be a default server error page' });
    answer({ status: 404, body: '<title>Museum</title><h1>Not found</h1><img src="/lost.jpg">' });
    const own = await run('technical-404-page');
    expect(own).toMatchObject({ status: 'fail', message: '404 page has little text and no navigation to lead a visitor on' });
    expect(own.details?.issues).not.toContain('Appears to be a default server error page');
  });
});

describe('technical-robots-txt-valid', () => {
  const robots = async (body: string) => {
    serve({ 'https://example.com/robots.txt': { body } });
    return run('technical-robots-txt-valid');
  };

  it('needs a User-agent only above rules', async () => {
    expect(await robots('Sitemap: https://example.com/sitemap.xml')).toMatchObject({ status: 'pass', message: expect.stringContaining('may fetch every page') });
    expect((await robots('User-agent: *\nSitemap: https://example.com/sitemap.xml')).status).toBe('pass');
    expect((await robots('Disallow: /admin\nSitemap: https://example.com/sitemap.xml')).status).toBe('fail');
    expect((await robots('Crawl-delay: 5')).status).toBe('fail');
    expect((await robots('Disallow: /a\nUser-agent: *\nDisallow: /b')).status).toBe('warn');
  });

  it('lets other records be, and finds slips and lines without a name', async () => {
    const rules = 'User-agent: *\nDisallow: /admin\n';
    expect(await robots(`${rules}Agentmap: https://example.com/agents.json\nLLMs: /llms.txt`)).toMatchObject({
      status: 'pass',
      details: { otherRecords: ['agentmap', 'llms'] },
    });
    for (const [line, name] of [['dissalow: /a', 'disallow'], ['User agent: x', 'user-agent'], ['Site-map: /s.xml', 'sitemap']]) {
      expect(await robots(rules + line), line).toMatchObject({ status: 'warn', details: { issues: [expect.stringContaining(`probably meant as "${name}"`)] } });
    }
    for (const line of ['no colon here', 'https://example.com/sitemap.xml', 'Keep out of here: please']) expect((await robots(rules + line)).status, line).toBe('warn');
  });
});

describe('technical-sitemap-exists', () => {
  const SITEMAP = 'https://example.com/sitemap.xml';
  const ROBOTS = { 'https://example.com/robots.txt': { body: `Sitemap: ${SITEMAP}` } };

  it('says that robots.txt names the sitemap, also when it is the usual address', async () => {
    serve(ROBOTS);
    expect(await run('technical-sitemap-exists')).toMatchObject({ status: 'warn', message: 'Sitemap referenced in robots.txt but not accessible (checked 1 location)' });
    serve({});
    expect(await run('technical-sitemap-exists')).toMatchObject({ status: 'fail', message: expect.stringContaining('no sitemap referenced') });
  });

  it('does not call a sitemap missing when the server or its protection fails to answer', async () => {
    serve({ [SITEMAP]: { status: 502 } });
    const broken = await run('technical-sitemap-exists');
    expect(broken).toMatchObject({ status: 'not-measured', reason: 'could-not-verify' });
    expect(broken.message).toContain('HTTP 502');
    serve({ ...ROBOTS, [SITEMAP]: { status: 202, body: CHALLENGE } });
    expect((await run('technical-sitemap-exists')).message).toContain('bot protection');
    serve({ [SITEMAP]: { status: 403, body: 'Forbidden' } });
    expect((await run('technical-sitemap-exists')).status).toBe('fail');
  });
});

describe('technical-sitemap-valid', () => {
  const text = async (body: string) => {
    serve({ 'https://example.com/robots.txt': { body: 'Sitemap: https://example.com/sitemap.txt' }, 'https://example.com/sitemap.txt': { body } });
    return run('technical-sitemap-valid');
  };

  it('accepts a text file with an address on every line, and nothing else', async () => {
    expect(await text('https://example.com/\r\nhttps://example.com/a\r\n')).toMatchObject({ status: 'pass', details: { isText: true, urlCount: 2 } });
    expect((await text('https://example.com/\nOur pages\n')).status).toBe('fail');
    expect((await text('https://example.com/\n/a\n')).status).toBe('fail');
  });

  it('does not judge a feed by the rules of a sitemap', async () => {
    const feed = await text('<?xml version="1.0"?><rss version="2.0"><channel><item><link>https://example.com/a</link></item></channel></rss>');
    expect(feed).toMatchObject({ status: 'not-measured', reason: 'not-applicable', details: { isFeed: true } });
    expect((await text('<?xml version="1.0"?><items><item>https://example.com/a</item></items>')).status).toBe('fail');
  });
});

describe('technical-www-redirect', () => {
  /** Where each host leads; a host left out answers itself */
  const www = async (leads: Record<string, string>, canonical = '') => {
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      const to = leads[new URL(String(input)).host];
      return new Response(null, to ? { status: 301, headers: { location: to } } : { status: 200 });
    }));
    return run('technical-www-redirect', {}, `<html><head>${canonical && `<link rel="canonical" href="${canonical}">`}</head></html>`);
  };

  it('does not read the canonical of another site as this one', async () => {
    const toBare = { 'www.example.com': 'https://example.com/' };
    expect((await www(toBare, 'https://www.letters.test/post')).status).toBe('pass');
    expect((await www({}, 'https://www.letters.test/post')).message).toContain('Both www and non-www versions are accessible');
    expect((await www({}, 'https://letters.test/post')).status).toBe('fail');
    expect((await www(toBare, 'https://www.example.com/')).status).toBe('warn');
  });

  it('names the third host that one of the names leads to', async () => {
    expect(await www({ 'www.example.com': 'https://checkout.example.com/' })).toMatchObject({
      status: 'fail',
      message: 'www.example.com leads to checkout.example.com, not to example.com',
    });
  });
});
