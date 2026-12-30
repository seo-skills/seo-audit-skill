import { describe, it, expect } from 'vitest';
import { resourceBrokenRedirectRule } from './resource-broken.js';
import { resourceLoopRedirectRule } from './resource-loop.js';
import { resourceChainRedirectRule } from './resource-chain.js';
import { brokenRedirectRule } from './broken.js';
import { resourceRedirectRule } from './resource.js';
import { mixedContentRule } from '../security/mixed-content.js';
import { createTestContext } from '../../testing/test-context.js';
import { metaRefreshRule } from './meta-refresh.js';
import { parseRefresh, MAX_REFRESH_CHARS } from './refresh.js';
import { httpRefreshRule } from './http-refresh.js';
import type { AssetInfo } from '../../types.js';

function asset(overrides: Partial<AssetInfo> = {}): AssetInfo {
  return {
    url: 'https://example.com/app.js',
    resourceType: 'script',
    statusCode: 200,
    headers: {},
    redirectChain: [],
    redirectLoop: false,
    ...overrides,
  };
}

describe('resourceBrokenRedirectRule', () => {
  it('reports as unmeasured when no render ran', async () => {
    const result = await resourceBrokenRedirectRule.run(createTestContext('<html></html>'));
    expect(result.weight).toBe(0);
    expect(result.status).toBe('not-measured');
  });

  it('passes when no redirected resource ends in an error status', async () => {
    const result = await resourceBrokenRedirectRule.run(
      createTestContext('<html></html>', {
        assets: [
          asset(),
          asset({
            url: 'https://example.com/old.css',
            redirectChain: [{ url: 'http://example.com/old.css', statusCode: 301 }],
          }),
          // A direct 404 with no redirect is js-failed-requests territory, not this rule's
          asset({ url: 'https://example.com/missing.png', resourceType: 'image', statusCode: 404 }),
        ],
      })
    );
    expect(result.status).toBe('pass');
    expect(result.score).toBe(100);
  });

  it('fails when a redirected resource ends in a 4xx status', async () => {
    const result = await resourceBrokenRedirectRule.run(
      createTestContext('<html></html>', {
        assets: [
          asset({
            url: 'https://example.com/gone.js',
            statusCode: 404,
            redirectChain: [{ url: 'https://example.com/old-gone.js', statusCode: 301 }],
          }),
        ],
      })
    );
    expect(result.status).toBe('fail');
    expect(result.score).toBe(0);
    expect(result.message).toContain('4xx/5xx');
    expect(result.details?.resources).toHaveLength(1);
  });

  it('fails when a redirected resource ends in a 5xx status', async () => {
    const result = await resourceBrokenRedirectRule.run(
      createTestContext('<html></html>', {
        assets: [
          asset({
            url: 'https://cdn.example.com/font.woff2',
            resourceType: 'font',
            statusCode: 503,
            redirectChain: [
              { url: 'https://example.com/font.woff2', statusCode: 301 },
              { url: 'https://cdn.example.com/fonts/font.woff2', statusCode: 302 },
            ],
          }),
        ],
      })
    );
    expect(result.status).toBe('fail');
    expect(result.message).toContain('4xx/5xx');
  });
});

describe('resourceLoopRedirectRule', () => {
  it('reports as unmeasured when no render ran', async () => {
    const result = await resourceLoopRedirectRule.run(createTestContext('<html></html>'));
    expect(result.weight).toBe(0);
    expect(result.status).toBe('not-measured');
  });

  it('passes when no resource loops', async () => {
    const result = await resourceLoopRedirectRule.run(
      createTestContext('<html></html>', {
        assets: [
          asset(),
          asset({
            redirectChain: [
              { url: 'http://example.com/app.js', statusCode: 301 },
              { url: 'https://example.com/app.js', statusCode: 301 },
            ],
          }),
        ],
      })
    );
    expect(result.status).toBe('pass');
  });

  it('fails when a resource loops back to itself', async () => {
    const result = await resourceLoopRedirectRule.run(
      createTestContext('<html></html>', {
        assets: [
          asset({
            url: 'https://example.com/style.css',
            resourceType: 'stylesheet',
            redirectLoop: true,
            redirectChain: [
              { url: 'https://example.com/style.css', statusCode: 302 },
              { url: 'https://example.com/style.css', statusCode: 302 },
            ],
          }),
        ],
      })
    );
    expect(result.status).toBe('fail');
    expect(result.score).toBe(0);
    expect(result.message).toContain('1 page resource is caught');
  });
});

describe('resourceChainRedirectRule', () => {
  it('reports as unmeasured when no render ran', async () => {
    const result = await resourceChainRedirectRule.run(createTestContext('<html></html>'));
    expect(result.weight).toBe(0);
    expect(result.status).toBe('not-measured');
  });

  it('passes on single-hop redirects and direct loads', async () => {
    const result = await resourceChainRedirectRule.run(
      createTestContext('<html></html>', {
        assets: [
          asset(),
          // Single-hop http -> https is normal and must not warn
          asset({
            redirectChain: [{ url: 'http://example.com/app.js', statusCode: 301 }],
          }),
        ],
      })
    );
    expect(result.status).toBe('pass');
    expect(result.details?.singleHopRedirects).toBe(1);
  });

  it('warns when a resource resolves through a multi-hop chain', async () => {
    const result = await resourceChainRedirectRule.run(
      createTestContext('<html></html>', {
        assets: [
          asset({
            url: 'https://cdn.example.com/app.js',
            redirectChain: [
              { url: 'http://example.com/app.js', statusCode: 301 },
              { url: 'https://example.com/app.js', statusCode: 302 },
            ],
          }),
        ],
      })
    );
    expect(result.status).toBe('warn');
    expect(result.score).toBe(50);
    expect(result.details?.chainedCount).toBe(1);
  });

  it('does not tell the owner to change an address the HTML does not hold', async () => {
    const chained = (first: string) => asset({
      url: 'https://end.test/x.gif',
      resourceType: 'image',
      redirectChain: [{ url: first, statusCode: 302 }, { url: 'https://mid.test/x.gif', statusCode: 302 }, { url: 'https://end.test/x.gif', statusCode: 200 }],
    });
    const html = '<html><body><script src="https://tags.test/tag.js"></script><img src="//pics.test/a.gif?x=1&amp;y=2" alt=""></body></html>';
    const run = async (...urls: string[]) => resourceChainRedirectRule.run(createTestContext(html, { assets: urls.map(chained) }));
    const WRITTEN = 'https://pics.test/a.gif?x=1&y=2';
    const PIXEL = 'https://sync.test/pixel?id=1';
    const OWN = 'https://example.com/old.gif';

    const pixel = await run(PIXEL);
    expect(pixel).toMatchObject({ status: 'warn', message: expect.stringContaining('not named in the HTML'), details: { notInHtml: 1, resources: [{ notInHtml: true }] } });
    expect(pixel.details?.recommendation).not.toContain('point directly');

    const written = await run(WRITTEN, OWN);
    expect(written.message).toMatch(/2 or more hops$/);
    expect(written.details).toMatchObject({ recommendation: 'Update the resource URLs to point directly at the final destination' });
    expect(written.details).not.toHaveProperty('notInHtml');

    const both = await run(WRITTEN, PIXEL);
    expect(both.message).toContain('1 of them on other sites');
    expect(both.details?.recommendation).toMatch(/^Update the resource URLs.*\. The others are on other sites/);
  });

  it('does not double-flag looping resources already failed by redirect-resource-loop', async () => {
    const result = await resourceChainRedirectRule.run(
      createTestContext('<html></html>', {
        assets: [
          asset({
            redirectLoop: true,
            redirectChain: [
              { url: 'https://example.com/a.js', statusCode: 302 },
              { url: 'https://example.com/b.js', statusCode: 302 },
              { url: 'https://example.com/a.js', statusCode: 302 },
            ],
          }),
        ],
      })
    );
    expect(result.status).toBe('pass');
  });
});

describe('brokenRedirectRule', () => {
  const PAGE = 'https://example.com/old';
  const run = (statusCode: number, chain: Array<{ url: string; statusCode: number }>) =>
    brokenRedirectRule.run(createTestContext('<html></html>', { url: PAGE, statusCode, redirectChain: chain }));

  it('passes a page reached directly, whatever its status', async () => {
    // The chain always holds the final response: one entry means no redirect,
    // so a plain 404 is a missing page, not a broken redirect
    const result = await run(404, [{ url: PAGE, statusCode: 404 }]);
    expect(result.status).toBe('pass');
  });

  it('fails a redirect that ends in a 404', async () => {
    const result = await run(404, [
      { url: PAGE, statusCode: 301 },
      { url: 'https://example.com/new', statusCode: 404 },
    ]);
    expect(result.status).toBe('fail');
    expect(result.details?.chainLength).toBe(2);
  });

  it('passes a direct 200, as before', async () => {
    expect((await run(200, [{ url: PAGE, statusCode: 200 }])).status).toBe('pass');
  });

  it('is not measured when no chain was recorded', async () => {
    expect((await run(200, [])).status).toBe('not-measured');
  });
});

describe('resourceRedirectRule', () => {
  const html = '<html><head><script src="http://cdn.example.com/app.js"></script></head><body><img src="http://example.com/a.png" alt="a"></body></html>';
  const context = () => createTestContext(html, { url: 'https://example.com/' });

  it('lists http resources on an https page but leaves the score to security-mixed-content', async () => {
    const result = await resourceRedirectRule.run(context());
    expect(result.status).toBe('pass');
    expect(result.details?.totalHttpResources).toBe(2);
    expect(result.details?.scoredBy).toBe('security-mixed-content');
    expect((await mixedContentRule.run(context())).status).toBe('fail');
  });
});

describe('redirect-meta-refresh', () => {
  const run = (meta: string) => metaRefreshRule.run(createTestContext(`<html><head>${meta}</head><body></body></html>`));

  it('warns on an instant redirect, which Google treats as a permanent one', async () => {
    const result = await run('<meta http-equiv="refresh" content="0; url=https://example.com/new">');
    expect(result.status).toBe('warn');
    expect(result.details?.targetUrl).toBe('https://example.com/new');
  });

  it('fails a delayed redirect (WCAG F40)', async () => {
    const result = await run('<meta http-equiv="refresh" content="5;url=/new">');
    expect(result.status).toBe('fail');
  });

  it('fails a refresh that reloads the page (WCAG F41)', async () => {
    expect((await run('<meta http-equiv="refresh" content="30">')).status).toBe('fail');
    expect((await run('<meta http-equiv="refresh" content="0">')).status).toBe('fail');
  });

  it('matches http-equiv in any letter case', async () => {
    expect((await run('<meta http-equiv="Refresh" content="10; URL=/new">')).status).toBe('fail');
    expect((await run('<meta HTTP-EQUIV="REFRESH" content="0;url=/new">')).status).toBe('warn');
  });

  it('passes content browsers ignore', async () => {
    expect((await run('<meta http-equiv="refresh" content="url=/new">')).status).toBe('pass');
  });

  it('lets a refresh due after more than 20 hours pass as a reload and warn as a redirect (WCAG F40, F41)', async () => {
    // 72,000 s is still inside the limit; one second more is past it
    expect((await run('<meta http-equiv="refresh" content="72000">')).status).toBe('fail');
    expect((await run('<meta http-equiv="refresh" content="72001">')).status).toBe('pass');
    expect((await run('<meta http-equiv="refresh" content="86400">')).status).toBe('pass');
    expect((await run('<meta http-equiv="refresh" content="72000; url=/new">')).status).toBe('fail');
    const redirect = await run('<meta http-equiv="refresh" content="86400; url=/new">');
    expect(redirect.status).toBe('warn');
    expect(redirect.details).toMatchObject({ delay: 86400, targetUrl: '/new' });
  });
});

describe('redirect-http-refresh', () => {
  const run = (refresh?: string) =>
    httpRefreshRule.run(createTestContext('<html><head></head><body></body></html>', { headers: refresh === undefined ? {} : { refresh } }));

  it('judges the header as the meta refresh is judged', async () => {
    expect((await run()).status).toBe('pass');
    const instant = await run('0; url=https://example.com/new');
    expect(instant.status).toBe('warn');
    expect(instant.details).toMatchObject({ refreshHeader: '0; url=https://example.com/new', delay: 0, targetUrl: 'https://example.com/new' });
    expect((await run('5;url=/new')).status).toBe('fail');
    expect((await run('30')).status).toBe('fail');
    expect((await run('86400')).status).toBe('pass');
    expect((await run('86400; url=/new')).status).toBe('warn');
    // Not a delay: browsers ignore it
    expect((await run('url=/new')).status).toBe('pass');
  });
});

describe('parseRefresh', () => {
  it('reads the delay and the URL as browsers do', () => {
    expect(parseRefresh('0; URL=/a')).toEqual({ delay: 0, targetUrl: '/a' });
    expect(parseRefresh(" 5, url = '/a b' trailing")).toEqual({ delay: 5, targetUrl: '/a b' });
    expect(parseRefresh('3 /next')).toEqual({ delay: 3, targetUrl: '/next' });
    expect(parseRefresh('.5;url=/a')).toEqual({ delay: 0, targetUrl: '/a' });
    expect(parseRefresh('5;url=')).toEqual({ delay: 5 });
    expect(parseRefresh('url=/a')).toBeNull();
  });

  it('reads a long run of spaces or control characters in linear time', () => {
    const run = ' '.repeat(200_000);
    const values = [
      // A quoted URL keeps the run, between two other characters
      `0; url='a${run}x'`,
      `0;a${'\u0001'.repeat(200_000)}x`,
      `${run}x`,
      `5${run}x`,
      `0;url=${run}`,
    ];
    const started = performance.now();
    for (const value of values) parseRefresh(value);
    expect(performance.now() - started).toBeLessThan(3000);
  });

  it(`reads only the first ${MAX_REFRESH_CHARS} characters`, () => {
    const long = parseRefresh(`0;url=/${'a'.repeat(10_000)}`);
    expect(long?.delay).toBe(0);
    expect(long?.targetUrl?.length).toBe(MAX_REFRESH_CHARS - '0;url='.length);
  });

  it('skips only ASCII whitespace, not a no-break space', () => {
    // Browsers stop at a no-break space: before the delay, or after it, the
    // refresh is ignored
    expect(parseRefresh('\u00a05;url=/a')).toBeNull();
    expect(parseRefresh('5\u00a0url=/a')).toBeNull();
    expect(parseRefresh('\t5;\nurl=/a\r')).toEqual({ delay: 5, targetUrl: '/a' });
    // A no-break space inside the URL is part of it
    expect(parseRefresh('0;url=\u00a0')).toEqual({ delay: 0, targetUrl: '\u00a0' });
  });
});
