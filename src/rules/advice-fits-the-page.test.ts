/**
 * Findings that are right and whose advice was not: a policy that is sent, a
 * tag a text names, files the site does not serve, and a logo too light for a
 * `srcset` to save anything.
 */
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../testing/test-context.js';
import type { AssetInfo, AuditContext, ImageCheck, UrlInfo } from '../types.js';
import { bodyStructureRule } from './htmlval/body-structure.js';
import { responsiveRule } from './images/responsive.js';
import { assetCachePolicyRule } from './perf/asset-cache-policy.js';
import { cspRule } from './security/csp.js';

describe('security-csp', () => {
  const judge = async (value?: string) => cspRule.run(createTestContext('', { headers: value ? { 'content-security-policy': value } : {} }));

  it('asks to add to the policy that is sent, and to try it first', async () => {
    const { status, details } = await judge("frame-ancestors 'self'");
    expect(status).toBe('warn');
    expect(details!['recommendation']).toMatch(/^Keep the policy you send and add default-src, script-src/);
    expect(details!['recommendation']).toContain('Report-Only');
    // Any new directive can stop a host the page uses, not only one for scripts
    const rest = (await judge("script-src 'self'; style-src 'self'; img-src 'self'; frame-ancestors 'self'")).details!['recommendation'];
    expect(rest).toMatch(/^Keep the policy you send and add default-src to it\. .*Content-Security-Policy-Report-Only first$/);
    expect((await judge()).details!['recommendation']).toBeUndefined();
  });
});

describe('htmlval-body-structure', () => {
  const judge = async (text: string) => bodyStructureRule.run(createTestContext(`<html><head></head><body>${text}</body></html>`));

  it.each(['<p>Paste it between the <body> tags.</p>', '<p>Below the <strong><body></strong> tag.</p>'])('%s names the tag', async (text) => {
    const { status, details } = await judge(text);
    expect(status).toBe('fail');
    expect(details!['recommendation']).toContain('&lt;body&gt;');
  });

  it.each(['<div></div>\n<body class="page">\n<p>Text</p>', '<div></div>\n<body>\n<p>Text</p>'])('%s opens a second body', async (text) => {
    expect((await judge(text)).details!['recommendation']).toContain('Keep one <head> and one <body>');
  });
});

describe('perf-asset-cache-policy', () => {
  const judge = async (...urls: string[]) => {
    const assets = urls.map((url): AssetInfo => ({ url, resourceType: 'script', statusCode: 200, headers: { 'cache-control': 'max-age=60' }, redirectChain: [], redirectLoop: false }));
    return assetCachePolicyRule.run(createTestContext('', { assets }));
  };
  const EMAIL = 'https://example.com/cdn-cgi/scripts/5c5dd728/cloudflare-static/email-decode.min.js';

  it('says whose the files are when none is the site\'s', async () => {
    const { status, message, details } = await judge(EMAIL, 'https://widget.test/w.js');
    expect(status).toBe('warn');
    expect(message).toContain('; 1 is added by the CDN (Cloudflare) and 1 comes from another domain (if you run that server, set the header there)');
    expect(details).toMatchObject({ addedByCdnCount: 1, otherDomainCount: 1 });
    expect(details!['recommendation']).toContain('If you run the other domain, set the header there');
  });

  it('leaves the general advice where a file is its own', async () => {
    const mixed = await judge(EMAIL, 'https://example.com/a.js');
    expect(mixed.message).toContain('of these: 1 is added by the CDN');
    expect(mixed.details!['recommendation']).toBeUndefined();
    // The site's own picture, resized on the way
    expect((await judge('https://example.com/cdn-cgi/image/width=400/hero.jpg')).message).not.toContain('CDN');
  });
});

describe('images-responsive', () => {
  const LOGO = 'https://example.com/logo.png';
  const judge = async (bytes: number | null | undefined) => {
    const results = new Map<string, UrlInfo>();
    if (bytes !== undefined) results.set(LOGO, { url: LOGO, verdict: 'ok', status: 200, contentLength: bytes } as UrlInfo);
    const image = { src: LOGO, alt: 'Shop', width: '343', height: '64' } as AuditContext['images'][number];
    return responsiveRule.run(
      createTestContext(`<img src="${LOGO}" alt="Shop" width="343" height="64">`, { images: [image], imageCheck: { results } as unknown as ImageCheck })
    );
  };

  it('leaves out a wide image whose file is known to be under 8 KB', async () => {
    expect(await judge(7_400)).toMatchObject({ status: 'pass', details: { tooLightToMatter: 1 } });
  });

  it.each([['8 KB', 8 * 1024], ['no stated size', null], ['no answer', undefined]])('keeps one with %s', async (_what, bytes) => {
    expect((await judge(bytes)).status).toBe('warn');
  });
});
