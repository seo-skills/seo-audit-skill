/**
 * The two rules that ask a page for links, on an answer that is no page to
 * take links from, and on pages that only look like one.
 */
import * as cheerio from 'cheerio';
import { describe, expect, it } from 'vitest';
import { createAuditContext } from '../../crawler/fetcher.js';
import type { AuditContext } from '../../types.js';
import { deadEndPagesRule } from './dead-end-pages.js';
import { internalPresentRule } from './internal-present.js';

const URL_ = 'https://shop.test/packages';
const TEXT = `<p>${'Words of a page that anybody can read. '.repeat(20)}</p>`;

async function judge(html: string, more: Partial<AuditContext> = {}) {
  const read = createAuditContext(more.url ?? URL_, { html, $: cheerio.load(html), headers: more.headers ?? {}, statusCode: 200, responseTime: 1 } as Parameters<typeof createAuditContext>[1]);
  const context = { ...read, ...more };
  return [await deadEndPagesRule.run(context), await internalPresentRule.run(context)];
}

const meta = (content: string) => `<html><head><meta http-equiv="refresh" content="${content}"></head><body>${TEXT}</body></html>`;

describe('links-dead-end-pages and links-internal-present', () => {
  it.each<[string, string, Partial<AuditContext>, string, string]>([
    ['a meta refresh of no delay', meta('0; url=/community/packages'), {}, 'not-applicable', '/community/packages'],
    ['a Refresh header of no delay', '', { headers: { refresh: '0; url=https://social.test/login' } }, 'not-applicable', 'https://social.test/login'],
    ['an RSS feed', '\uFEFF<?xml version="1.0"?>\n<!-- made by hand -->\n<rss version="2.0"><channel><title>News</title></channel></rss>', {}, 'not-applicable', 'feed'],
    ['an Atom feed', `<feed xmlns="http://www.w3.org/2005/Atom"><title>News</title><summary>${TEXT}</summary></feed>`, {}, 'not-applicable', 'feed'],
    ['a sign-in form in place of the page', `<html><body>${TEXT}</body></html>`, { finalUrl: 'https://shop.test/account/login?next=/packages' }, 'could-not-verify', 'sign-in form'],
  ])('ask %s for no links', async (_what, html, more, reason, says) => {
    for (const result of await judge(html, more)) expect(result).toMatchObject({ status: 'not-measured', reason, message: expect.stringContaining(says) });
  });

  it.each<[string, string, Partial<AuditContext>]>([
    ['a refresh after five seconds', meta('5; url=/community/packages'), {}],
    ['a refresh header after five seconds', `<html><body>${TEXT}</body></html>`, { headers: { refresh: '5; url=/new' } }],
    ['a page that reloads itself', meta('0'), {}],
    ['a refresh for those without scripts', `<html><head><noscript><meta http-equiv="refresh" content="0; url=/plain"></noscript></head><body>${TEXT}</body></html>`, {}],
    ['a page without links', `<html><body>${TEXT}</body></html>`, {}],
    ['a page about feeds', `<html><body>${TEXT}<code>&lt;rss&gt;</code><pre><rss></rss></pre></body></html>`, {}],
    ['a sign-in page itself', `<html><body>${TEXT}</body></html>`, { url: 'https://shop.test/login' }],
  ])('still warn on %s', async (_what, html, more) => {
    for (const result of await judge(html, more)) expect(result.status).toBe('warn');
  });

  it('pass a page that sends on and still has links', async () => {
    const html = meta('0; url=/community/packages').replace(TEXT, '<a href="/community/packages">Packages</a>');
    for (const result of await judge(html)) expect(result.status).toBe('pass');
  });
});
