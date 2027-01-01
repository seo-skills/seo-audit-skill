/** Links and pages whose address or words look like a finding, and the nearest ones that are */
import { describe, expect, it } from 'vitest';
import * as cheerio from 'cheerio';
import { createAuditContext, type FetchResult } from '../../crawler/fetcher.js';
import { createTestContext } from '../../testing/test-context.js';
import type { AuditContext, SiteContext, UrlInfo } from '../../types.js';
import { externalRedirectRule } from './external-redirect.js';
import { nofollowAppropriateRule } from './nofollow-appropriate.js';
import { weakInboundRule } from './weak-inbound.js';

const PAGE = 'https://shop.test/2026/02/new-issue.html';
const page = (html: string): AuditContext =>
  createAuditContext(PAGE, { html, $: cheerio.load(html), headers: {}, statusCode: 200, responseTime: 1 } as FetchResult);

describe('links-external-redirect: a share button of a blog', () => {
  const ending = async (from: string, finalUrl: string) => {
    const context = page(`<a href="${from}">Share</a>`);
    const { href } = context.links[0];
    const results = new Map([[href, { url: href, finalUrl, status: 200 } as UrlInfo]]);
    return (await externalRedirectRule.run({ ...context, externalLinks: { enabled: true, results, notChecked: new Set(), linkedFrom: new Map() } } as AuditContext)).status;
  };
  const SHARE = 'https://blog.example/share-post/1/2?target=x';

  it('FIXED has not moved when it ends at a share form for this page', async () => {
    expect(await ending(SHARE, `https://x.com/intent/post?url=${PAGE}?spref%3Dtw&text=New`)).toBe('pass');
    expect(await ending(SHARE, `https://www.facebook.com/share_channel/?type=reshare&link=${encodeURIComponent(PAGE)}`)).toBe('pass');
  });

  it('is told when the form is for another page, or the end is no form', async () => {
    expect(await ending(SHARE, 'https://x.com/intent/post?url=https://shop.test/2025/other.html')).toBe('warn');
    expect(await ending(SHARE, `https://other.example/read?url=${encodeURIComponent(PAGE)}`)).toBe('warn');
  });
});

describe('links-nofollow-appropriate: the word "sponsored"', () => {
  const link = '<a href="https://event.example/sponsors">sponsored</a>';
  const status = async (html: string) => (await nofollowAppropriateRule.run(page(html))).status;

  it('FIXED is no label as the verb of a sentence', async () => {
    expect(await status(`<p>We have ${link} various conferences this year.</p>`)).toBe('pass');
  });

  it('FIXED is no label where the sentence goes on in the next links', async () => {
    const more = (text: string) => `<a href="https://other.example/">${text}</a>`;
    expect(await status(`<p>We have ${link} ${more('various')} ${more('conferences')} in the past year.</p>`)).toBe('pass');
    expect(await status(`<p>Acme ${link} ${more('read more')}</p>`)).toBe('warn');
    expect(await status(`<p>Our guide ${link} ${more('by Acme')} this week</p>`)).toBe('warn');
  });

  it.each([
    `<p>This is a ${link} post about lamps.</p>`,
    `<p>This article contains ${link} links to shops.</p>`,
    `<p>Read our ${link} review of the lamp.</p>`,
    `<p>This is a ${link} guide to lamps.</p>`,
    `<p>We write [${link}] beside such links.</p>`,
    '<p>We write <a href="https://event.example/">[sponsored]</a> beside such links.</p>',
  ])('FIXED is a label before what is paid for, or in brackets: %s', async (html) => {
    expect(await status(html)).toBe('warn');
  });

  it.each([
    link,
    `<p>(${link})</p>`,
    `<p>This post is ${link}.</p>`,
    `<p>This post is ${link} by Acme</p>`,
    `<p>Our guide, ${link} by Acme</p>`,
    `<p>Acme ${link}</p>`,
    `<p>Acme ${link} Read more</p>`,
    `<p>Acme: ${link} content</p>`,
    `<p>We have ${link} various conferences.</p><p>${link}</p>`,
    '<p>We have <a href="https://event.example/">Sponsored</a> links</p>',
  ])('is still one in %s', async (html) => {
    expect(await status(html)).toBe('warn');
  });
});

describe('links-weak-inbound: a search result', () => {
  const judge = (url: string, html = '<html></html>') => {
    const site = {
      entryUrl: 'https://shop.test/', pageCount: 2, depthByUrl: new Map(), inboundLinksByUrl: new Map(), outboundLinksByUrl: new Map(),
      inboundEdgesByUrl: new Map([[url, [{ from: 'https://shop.test/', nofollow: false, anchor: 'x', chrome: false }]]]), normalize: (one: string) => one,
    } as unknown as SiteContext;
    return weakInboundRule.run(createTestContext(html, { url, site }));
  };

  it('FIXED is not to be given more links', async () => {
    expect(await judge('https://shop.test/people?q=ada')).toMatchObject({ status: 'not-measured', reason: 'not-applicable', message: expect.stringContaining('url-internal-search') });
  });

  it.each(['/authors?keyword=R', '/people', '/people?dept=3'])('still asks for them at %s', async (path) => {
    expect((await judge(`https://shop.test${path}`)).status).toBe('warn');
  });

  it('FIXED asks for no links to an error that is sent with status 200', async () => {
    const shown = '<html><head><title>404 - Page not found | Shop</title></head><body><h1>Page not found</h1><p>Sorry.</p></body></html>';
    expect(await judge('https://shop.test/people', shown)).toMatchObject({ status: 'not-measured', reason: 'not-applicable', message: expect.stringContaining('technical-soft-404') });
  });
});
