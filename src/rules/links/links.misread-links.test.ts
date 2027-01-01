/**
 * Links that work, and were reported as broken, empty or badly written; and
 * the words said about those that do not.
 */
import { runRules } from '../../testing/run-rules.js';
import { describe, expect, it } from 'vitest';
import * as cheerio from 'cheerio';
import { createAuditContext, type FetchResult } from '../../crawler/fetcher.js';
import { createTestSite } from '../../testing/test-context.js';
import type { AuditContext, AuditRule, InboundEdge, RuleResult, SiteContext, UrlInfo } from '../../types.js';
import { brokenInternalRule } from './broken-internal.js';
import { invalidLinksRule } from './invalid-links.js';
import { anchorTextRule } from './anchor-text.js';
import { avoidableRedirectRule } from './avoidable-redirect.js';
import { brokenFragmentRule } from './broken-fragment.js';
import { deadEndPagesRule } from './dead-end-pages.js';
import { externalRedirectRule } from './external-redirect.js';
import { httpsDowngradeRule } from './https-downgrade.js';
import { inboundAllNofollowRule } from './inbound-all-nofollow.js';
import { inboundLowQualityRule } from './inbound-low-quality.js';
import { internalPresentRule } from './internal-present.js';
import { localhostRule } from './localhost.js';
import { nofollowAppropriateRule } from './nofollow-appropriate.js';
import { nofollowInternalRule } from './nofollow-internal.js';
import { nonHttpProtocolRule } from './non-http-protocol.js';
import { onclickRule } from './onclick.js';
import { orphanPagesRule } from './orphan-pages.js';
import { redirectChainsRule } from './redirect-chains.js';
import { whitespaceHrefRule } from './whitespace-href.js';

const PAGE = 'https://shop.test/list';

/** A page as the crawler reads it */
function page(html: string, extra: Partial<AuditContext> = {}): AuditContext {
  const fetched = { html, $: cheerio.load(html), headers: {}, statusCode: 200, responseTime: 1 } as FetchResult;
  return { ...createAuditContext(PAGE, fetched), ...extra };
}
const run = async (rule: AuditRule, context: AuditContext): Promise<RuleResult> => rule.run(context);

/** A service that knows these answers */
function answering(answers: Record<string, Partial<UrlInfo>>): NonNullable<AuditContext['urls']> {
  const ask = async (url: string) => ({ url, finalUrl: url, status: 200, headers: {}, ...answers[url] }) as UrlInfo;
  return { status: ask, get: ask, firstHop: ask } as unknown as NonNullable<AuditContext['urls']>;
}
const seen = (answers: Record<string, number>): SiteContext =>
  ({ formStatus: new Map(Object.entries(answers).map(([url, status]) => [url, { status }])), normalize: (url: string) => url }) as unknown as SiteContext;

describe('links-invalid: the first line of a table of contents', () => {
  it('leaves out the one "#" among links to sections', async () => {
    const contents = '<ul><li><a href="#">Overview</a></li><li><a href="#a">A</a></li><li><a href="#b">B</a></li></ul>';
    expect(await run(invalidLinksRule, page(contents))).toMatchObject({ status: 'pass', details: { linksToThisPage: 1 } });
  });

  it.each([
    ['a menu that a script opens', '<ul><li><a href="#">Shop</a></li><li><a href="/a">A</a></li><li><a href="/b">B</a></li></ul>'],
    ['a menu of sections', '<ul><li><a href="#">Topics</a><ul><li><a href="#a">A</a></li><li><a href="#b">B</a></li></ul></li></ul>'],
    ['more than one', '<ul><li><a href="#">A</a></li><li><a href="#">B</a></li><li><a href="#b">C</a></li></ul>'],
  ])('still names %s', async (_, html) => {
    expect((await run(invalidLinksRule, page(html))).status).toBe('warn');
  });
});

describe('links-broken-internal: a server error', () => {
  const HTML = '<a href="/a">A</a><a href="/b">B</a>';
  const A = 'https://shop.test/a';
  const B = 'https://shop.test/b';

  it('is asked once more, and forgotten when it has passed', async () => {
    const context = page(HTML, { site: seen({ [A]: 500, [B]: 200 }), urls: answering({}) });
    expect(await run(brokenInternalRule, context)).toMatchObject({ status: 'pass', details: { answeredOnSecondTry: 1 } });
  });

  it('that stays is the fault of the page', async () => {
    const context = page(HTML, { site: seen({ [A]: 500, [B]: 200 }), urls: answering({ [A]: { status: 502 } }) });
    expect(await run(brokenInternalRule, context)).toMatchObject({
      status: 'fail',
      message: '1 internal link leads to a server error (HTTP 502) out of 2',
      details: { serverErrorCount: 1, brokenLinks: [{ href: A, statusCode: 502 }] },
    });
  });

  it('stands when the second try gets no answer', async () => {
    const context = page(HTML, { site: seen({ [A]: 504, [B]: 200 }), urls: answering({ [A]: { status: 0, failure: 'timeout' } }) });
    expect(await run(brokenInternalRule, context)).toMatchObject({ status: 'fail', details: { brokenLinks: [{ statusCode: 504 }] } });
  });

  it('is not asked for when the page is gone, and names where a redirect ended', async () => {
    const context = page(HTML, { site: seen({ [A]: 404 }), urls: answering({ [B]: { status: 404, finalUrl: 'https://old.test/x' } }) });
    expect(await run(brokenInternalRule, context)).toMatchObject({
      status: 'fail',
      message: 'Found 2 broken internal links out of 2',
      details: { brokenLinks: [{ href: A, statusCode: 404 }, { href: B, statusCode: 404, finalUrl: 'https://old.test/x' }] },
    });
  });
});

describe('links-broken-fragment: links a script answers', () => {
  it.each([
    ['a route', '<a href="#/portal/signup">Join</a>'],
    ['a filter', '<a data-filter="a" href="#a">a</a>'],
    ['a video', '<a href="#film" data-media-url="/film.mp4" data-media>Film</a>'],
    ['a link the script picks', `<a href="#chat/">Chat</a><script>document.querySelectorAll('a[href="#chat"], a[href="#chat/"]').forEach(open)</script>`],
    ['a section marked by name', '<a href="#contact">Contact</a><div data-name="contact"></div>'],
  ])('%s', async (_, html) => {
    expect((await run(brokenFragmentRule, page(html))).status).toBe('not-measured');
  });

  it('still names one that nothing answers', async () => {
    const html = `<a href="#intro">Intro</a><a href="#/x">X</a><script>document.querySelector('a[href="#chat"]')</script>`;
    expect(await run(brokenFragmentRule, page(html))).toMatchObject({ status: 'warn', details: { brokenFragments: ['intro'], leftToScript: 1 } });
  });
});

describe('a file that proves who owns the site needs no links', () => {
  it.each([deadEndPagesRule, internalPresentRule])('$id', async (rule) => {
    const text = 'google-site-verification: google72a.html';
    expect((await runRules(page(text), [rule.id]))[rule.id].status).toBe('not-measured');
    expect((await run(rule, page(`<p>${text}</p><p>and more</p>`))).status).toBe('warn');
  });
});

describe('links-external-redirect', () => {
  /** The page links `url`, which ends at `finalUrl` */
  const ending = (url: string, finalUrl: string) => {
    const context = page(`<a href="${url}">x</a>`);
    const href = context.links[0].href;
    const results = new Map([[href, { url: href, finalUrl, status: 200 } as UrlInfo]]);
    return run(externalRedirectRule, { ...context, externalLinks: { enabled: true, results, notChecked: new Set(), linkedFrom: new Map() } } as AuditContext);
  };

  it.each([
    ['https://www.facebook.com/sharer/sharer.php?u=', 'https://www.facebook.com/share_channel/?type=empty'],
    ['http://www.x.com/share?url=https://shop.test//list', 'https://twitter.com/share?url=https://shop.test//list'],
    ['https://account.shop.example/', 'https://account.shop.example/authentication/oauth/authorize?nonce=1&state=2'],
    ['https://shop.go.link/?adj_t=1', 'https://play.google.com/store/apps/details?id=shop'],
    ['https://goo.gl/maps/abc', 'https://www.google.com/maps/place/x'],
  ])('%s has not moved', async (from, to) => {
    expect((await ending(from, to)).status).toBe('pass');
  });

  it('names an address that moved, and the site under its other name for what it is', async () => {
    expect(await ending('https://jobs.other.example/', 'https://jobs.new.example/')).toMatchObject({ status: 'warn', message: expect.stringMatching(/^1 external link redirects/) });
    expect(await ending('http://www.shop.test/a', 'https://www.shop.test/a')).toMatchObject({ status: 'warn', message: expect.stringContaining('to this site under its other name'), details: { toOwnOtherName: 1 } });
  });
});

describe('links-redirect-chains: where the last address is no better', () => {
  const ending = (href: string, finalUrl: string, status = 200, first = 302) => {
    const site = { formStatus: new Map([[href, { status: first, location: finalUrl }], [finalUrl, { status }]]), normalize: (url: string) => url } as unknown as SiteContext;
    return page(`<a href="${href}">x</a>`, { site, urls: answering({}) });
  };

  it.each([
    ['a sign-in form', 'https://shop.test/odeme', 'https://shop.test/kullanici/oturumac'],
    ['an account page', 'https://shop.test/account/register', 'https://uk.shop.test/pages/account-error'],
    ['a share button', 'https://shop.test/a?share=mastodon', 'https://mastodon.example/share'],
  ])('%s', async (_, from, to) => {
    expect(await run(redirectChainsRule, ending(from, to))).toMatchObject({ status: 'pass', details: { redirectedForThisVisit: 1 } });
  });

  it('leaves an address that is gone to links-broken-internal', async () => {
    const context = ending('https://shop.test/x/', 'https://shop.test/x', 404, 301);
    expect((await run(redirectChainsRule, context)).status).toBe('pass');
    expect((await run(avoidableRedirectRule, context)).status).toBe('pass');
    expect((await run(avoidableRedirectRule, ending('https://shop.test/x/', 'https://shop.test/x', 200, 301))).status).toBe('warn');
    // The crawler was refused; a visitor may not be
    expect((await run(avoidableRedirectRule, ending('https://shop.test/x/', 'https://shop.test/x', 403, 301))).status).toBe('warn');
  });

  it('does not say to link the home page in place of a lost one', async () => {
    const recommendation = async (to: string) => (await run(redirectChainsRule, ending('https://shop.test/lost', to, 200, 301))).details?.recommendation;
    expect(await recommendation('https://shop.test/')).toMatch(/^Find the page/);
    expect(await recommendation('https://shop.test/new')).toMatch(/^Update links/);
  });

  it('knows a section that moved to a site of its own', async () => {
    const recommendation = async (to: string) => (await run(redirectChainsRule, ending('https://shop.test/status', to, 200, 301))).details?.recommendation;
    expect(await recommendation('https://shop-status.example/')).toMatch(/^Update links/);
    expect(await recommendation('https://other.example/')).toMatch(/^Find the page/);
  });
});

describe('links into a page', () => {
  const A = 'https://shop.test/a';
  const HOME = 'https://shop.test/';
  /** `/a`, linked once from the home page */
  async function linked(head: string, extra: { nofollow?: boolean; statusCode?: number; unread?: number } = {}): Promise<AuditContext> {
    const { site, contexts } = await createTestSite([
      { url: HOME, html: `<head>${head}</head><h1>Shop</h1>`, statusCode: extra.statusCode ?? 200 },
      { url: A, html: '<h1>A</h1>' },
    ]);
    const edge: InboundEdge = { from: HOME, nofollow: extra.nofollow ?? false, anchor: 'A', chrome: false };
    site.inboundEdgesByUrl = new Map([[A, [edge]]]);
    for (let i = 0; i < (extra.unread ?? 0); i++) site.inboundLinksByUrl.set(`https://shop.test/unread-${i}`, new Set([HOME]));
    return contexts.get(A)!;
  }

  it.each([
    ['its own www. form', '<link rel="canonical" href="https://www.shop.test/">', 'pass'],
    ['the page linked', `<link rel="canonical" href="${A}">`, 'pass'],
    ['a third page', '<link rel="canonical" href="https://shop.test/c">', 'warn'],
  ])('a source whose canonical is %s', async (_, head, status) => {
    expect((await run(inboundLowQualityRule, await linked(head))).status).toBe(status);
  });

  it('an error page passes nothing on, and is no fault of the links', async () => {
    expect((await run(inboundLowQualityRule, await linked('', { statusCode: 404 }))).status).toBe('not-measured');
  });

  it.each([inboundLowQualityRule, inboundAllNofollowRule])('$id says how much was not read', async (rule) => {
    const whole = await run(rule, await linked('', { nofollow: true }));
    expect(whole).toMatchObject({ status: 'warn' });
    expect(whole.advisory).toBeUndefined();
    expect(await run(rule, await linked('', { nofollow: true, unread: 5 }))).toMatchObject({ status: 'warn', advisory: true, details: { unreadPages: 5 } });
  });

  it('links-orphan-pages names the linked address of the same content', async () => {
    const text = `<main><h1>Guide</h1><p>${'How to start with the shop and its many shelves. '.repeat(5)}</p></main>`;
    const { site, contexts } = await createTestSite([
      { url: HOME, html: '<h1>Shop</h1>' },
      { url: 'https://shop.test/guide', html: text },
      { url: 'https://shop.test/guide.html', html: text },
      { url: 'https://shop.test/lonely', html: '<main><h1>Lonely</h1><p>Nothing here is said on any other page of the shop at all.</p></main>' },
    ]);
    site.inboundLinksByUrl.set('https://shop.test/guide', new Set([HOME]));
    expect(await run(orphanPagesRule, contexts.get('https://shop.test/guide.html')!)).toMatchObject({ status: 'fail', details: { linkedTwin: 'https://shop.test/guide' } });
    const lonely = await run(orphanPagesRule, contexts.get('https://shop.test/lonely')!);
    expect(lonely.status).toBe('fail');
    expect(lonely.details).not.toHaveProperty('linkedTwin');
    expect(lonely.advisory).toBeUndefined();
  });
});

describe('links-localhost: an address shown to the reader', () => {
  it.each([
    ['<a href="http://localhost:8000">http://localhost:8000</a>', 'warn'],
    ['<a href="http://localhost:5173">localhost:5173</a>', 'warn'],
    ['<a href="http://localhost:8080/view/New"><code>/view/New</code></a>', 'warn'],
    ['<a href="http://localhost:8000/">/</a>', 'fail'],
    ['<a href="http://localhost:8000">Our shop</a>', 'fail'],
    ['<a href="http://localhost:8000">http://localhost:8000</a><a href="http://localhost:8000">Shop</a>', 'fail'],
    ['<a href="http://localhost:8000">http://localhost:8000</a><script src="http://localhost:3000/a.js"></script>', 'fail'],
  ])('%s: %s', async (html, status) => {
    expect((await run(localhostRule, page(html))).status).toBe(status);
  });
});

describe('links-nofollow-appropriate: "sponsored" as a label', () => {
  const judge = async (text: string) => (await run(nofollowAppropriateRule, page(`<a href="https://other.example/">${text}</a>`))).status;

  it.each(['Office of Sponsored Projects', 'Sponsored Programs', 'state-sponsored attackers', 'still sponsored by them', 'non-sponsored video', '#sponsored', 'paid partnership features', 'less engagement with sponsored content than others'])('%s is none', async (text) => {
    expect(await judge(text)).toBe('pass');
  });

  it.each(['Sponsored', 'sponsored', 'Sponsored: a new shoe', 'Sponsored by Acme', 'Sponsored offer', 'sponsored post', 'A new shoe (sponsored)', 'A new shoe | Sponsored', 'my affiliate link', 'Paid partnership with Acme'])('%s is one', async (text) => {
    expect(await judge(text)).toBe('warn');
  });
});

describe('links-nofollow-internal: where nofollow is right', () => {
  it('leaves out share buttons, paid links and empty hidden ones', async () => {
    const html = '<a rel="nofollow" href="/list?share=mastodon">Share</a><a rel="nofollow sponsored" href="/click">Offer</a><a rel="nofollow" href="/trap" hidden></a>';
    expect(await run(nofollowInternalRule, page(html))).toMatchObject({ status: 'pass', details: { notForCrawlers: 3 } });
    expect((await run(nofollowInternalRule, page('<a rel="nofollow" href="/a?share=1">A</a>'))).status).toBe('warn');
  });
});

describe('links-onclick: reading the address is not leaving the page', () => {
  it.each([
    ['a copy button', 'event.preventDefault(); navigator.clipboard.writeText(window.location.href).then(function () { done(); })', 'pass'],
    ['a function kept for after the sign-in', "showModal('a', { onUserLogin: function onUserLogin() { window.location.replace('/workspace'); } })", 'pass'],
    ['an assignment', "window.location='/funding'", 'fail'],
    ['a call', "document.location.assign('/funding')", 'fail'],
    ['a new query', "location.search = '?page=2'", 'fail'],
    ['code in a timeout', "setTimeout(&quot;location.href='/funding'&quot;, 0)", 'fail'],
  ])('%s', async (_, onclick, status) => {
    expect((await run(onclickRule, page(`<button onclick="${onclick}">x</button>`))).status).toBe(status);
  });
});

describe('the words said about an address', () => {
  it('links-anchor-text reads a heading without the "#" that links to it', async () => {
    const html = '<h2 id="site"><a href="#site">#</a> site</h2><a href="#site">site</a>';
    expect((await run(anchorTextRule, page(html))).status).toBe('pass');
  });

  it('links-https-downgrade leaves out a device on the reader\'s own network', async () => {
    expect((await run(httpsDowngradeRule, page('<a href="http://192.168.16.1/">setup</a>'))).status).toBe('pass');
    expect(await run(httpsDowngradeRule, page('<a href="http://192.168.16.1/">setup</a><a href="http://other.example/">x</a>'))).toMatchObject({ status: 'warn', details: { httpLinkCount: 1 } });
  });

  it('links-non-http-protocol knows tel: mistyped', async () => {
    expect(await run(nonHttpProtocolRule, page('<a href="te:+0 212 371 71 10">call</a>'))).toMatchObject({ status: 'warn', message: expect.stringContaining('"tel:" mistyped'), details: { mistypedTel: 1 } });
    for (const href of ['sms:+902125551020', 'ftp://files.test/1234567', 'te:12']) {
      expect((await run(nonHttpProtocolRule, page(`<a href="${href}">x</a>`))).message).toMatch(/non-HTTP protocol/);
    }
  });

  it('links-whitespace-href tells the spaces a browser strips from those it keeps', async () => {
    const plain = await run(whitespaceHrefRule, page('<a href=" /a ">a</a>'));
    expect(plain).toMatchObject({ status: 'warn', advisory: true, message: expect.stringContaining('browsers strip') });
    const kept = await run(whitespaceHrefRule, page('<a href="/a\u00a0">a</a>'));
    expect(kept).toMatchObject({ status: 'warn', message: expect.stringContaining('no-break space') });
    expect(kept.advisory).toBeUndefined();
    expect(await run(whitespaceHrefRule, page('<a href=" Silver Falcon">a</a>'))).toMatchObject({ advisory: true, message: expect.stringContaining('where the address belongs') });
  });
});
