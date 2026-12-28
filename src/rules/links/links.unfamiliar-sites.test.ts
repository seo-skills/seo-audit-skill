/**
 * What the link rules said wrongly on sites they were not written against
 * (angular.dev, css-tricks.com, ikea.com, webtekno.com, a WooCommerce shop),
 * each with the closest real problem, which must still be found.
 */
import * as cheerio from 'cheerio';
import { describe, expect, it } from 'vitest';
import type { AuditContext, InboundEdge, RuleResult, SiteContext } from '../../types.js';
import { createAuditContext } from '../../crawler/fetcher.js';
import type { UrlInfo } from '../../net/url-service.js';
import { anchorTextRule } from './anchor-text.js';
import { brokenFragmentRule } from './broken-fragment.js';
import { chromeInboundRule } from './chrome-inbound.js';
import { externalRedirectRule } from './external-redirect.js';
import { inboundAnchorTextRule } from './inbound-anchor-text.js';
import { invalidLinksRule } from './invalid-links.js';
import { onclickRule } from './onclick.js';
import { nofollowInternalRule } from './nofollow-internal.js';
import { telMailtoRule } from './tel-mailto.js';
import { weakInboundRule } from './weak-inbound.js';

/** A page as the crawler reads it */
function page(url: string, body: string, more: Partial<AuditContext> = {}): AuditContext {
  const html = `<html><head></head><body>${body}</body></html>`;
  const read = createAuditContext(url, { html, $: cheerio.load(html), headers: {}, statusCode: 200, responseTime: 1 } as Parameters<typeof createAuditContext>[1]);
  return { ...read, ...more };
}

const run = async (rule: { run(context: AuditContext): RuleResult | Promise<RuleResult> }, context: AuditContext) => rule.run(context);

describe('links-anchor-text', () => {
  const PAGE = 'https://angular.dev/guide/forms';
  const PERMALINK = '<h2 id="more-information"><a href="#more-information">More information</a></h2>';

  it("does not ask a heading's link to itself to describe a page", async () => {
    expect((await run(anchorTextRule, page(PAGE, PERMALINK))).status).toBe('pass');
  });

  it('still finds it when the same words link another page, and on a heading that links one', async () => {
    const both = await run(anchorTextRule, page(PAGE, `${PERMALINK}<p><a href="/guide/di">More information</a></p>`));
    // Reported once: the same words are charged to a11y-link-text
    expect(both.details).toMatchObject({ countedUnder: 'a11y-link-text' });
    const other = await run(anchorTextRule, page(PAGE, '<h2><a href="/guide/di">More information</a></h2>'));
    expect(other.details).toMatchObject({ countedUnder: 'a11y-link-text' });
  });

  it('does not say that a link without any text has a descriptive one', async () => {
    const result = await run(anchorTextRule, page(PAGE, '<a href="/a">Reactive forms</a><a href="https://app.netlify.com/start"></a>'));
    expect(result).toMatchObject({ status: 'pass', details: { linksWithoutText: 1 } });
    expect(result.message).toContain('1 of 2 has no text at all');
  });
});

describe('links-broken-fragment', () => {
  const PAGE = 'https://css-tricks.com/guide/';
  const broken = async (body: string) => run(brokenFragmentRule, page(PAGE, body));

  it('knows the fragments a browser finds without an element of that very id', async () => {
    const body = `<a href="#top">Back to top</a><a href="#Top">Top</a>
      <h2 id="ürünler">Ürünler</h2><a href="#%C3%BCr%C3%BCnler">Ürünler</a>
      <h2 id="intro">Intro</h2><a href="#intro:~:text=grid">Grid</a><a href="#:~:text=flex">Flex</a>
      <a name="old">Old</a><a href="#old">Old anchor</a>`;
    expect((await broken(body)).status).toBe('pass');
  });

  it('still reports the skip link that leads nowhere, and only that', async () => {
    const result = await broken('<a href="#maincontent">Skip to main content</a><a href="#top">Back to top</a>');
    expect(result.status).toBe('warn');
    expect(JSON.stringify(result.details)).toContain('maincontent');
    expect(JSON.stringify(result.details)).not.toContain('"top"');
  });

  it('does not take the name of a form field or a meta tag for a target', async () => {
    expect((await broken('<input name="email"><a href="#email">Email</a>')).status).toBe('warn');
  });
});

describe('links-broken-fragment, on who.int', () => {
  const PAGE = 'https://www.who.int/countries';
  const LETTERS = '<ul><li><a href="/countries#A">A</a></li><li><a href="/countries#B">B</a></li></ul>';
  const SLOT = '<a href="#XWVXNQGG" style="display: none"></a>';

  it('leaves out the empty, hidden links a script fills', async () => {
    expect(await run(brokenFragmentRule, page(PAGE, SLOT))).toMatchObject({ status: 'pass', details: { fragmentLinksChecked: 0 } });
    // A link with words, or one a visitor sees, is a link
    expect((await run(brokenFragmentRule, page(PAGE, '<a href="#give" style="display: none">Donate</a>'))).status).toBe('warn');
    expect((await run(brokenFragmentRule, page(PAGE, `${SLOT}<a href="#XWVXNQGG">Donate</a>`))).status).toBe('warn');
  });

  it.each([
    "var a = $(location).attr('hash'); if (a.length == 2) { $('a').filter(byLetter).click(); }",
    'var hash = document.location.hash.substr(1);',
    "window.addEventListener('hashchange', sync);",
  ])('cannot tell where a script reads the fragment: %s', async (script) => {
    expect(await run(brokenFragmentRule, page(PAGE, `${LETTERS}<script>${script}</script>`))).toMatchObject({
      status: 'not-measured',
      reason: 'could-not-verify',
      details: { brokenFragments: ['A', 'B'] },
    });
  });

  it('still warns where a script asks for one other fragment only', async () => {
    const popup = `<script>if (window.location.hash === '#signup') openPopup(); if ('#cart' == location.hash) openCart();</script>`;
    expect((await run(brokenFragmentRule, page(PAGE, LETTERS + popup))).status).toBe('warn');
    expect((await run(brokenFragmentRule, page(PAGE, `<a href="#signup">Sign up</a>${popup}`))).status).toBe('not-measured');
  });

  it('still warns where no script reads it, one that only sets it included', async () => {
    expect((await run(brokenFragmentRule, page(PAGE, LETTERS))).status).toBe('warn');
    expect((await run(brokenFragmentRule, page(PAGE, `${LETTERS}<script>location.hash = 'A'; var hash = md5(x);</script>`))).status).toBe('warn');
  });
});

describe('links-onclick', () => {
  const PAGE = 'https://www.who.int/emergencies/overview';
  const judge = async (body: string) => (await run(onclickRule, page(PAGE, body))).status;

  it('accepts a button that holds the link it opens', async () => {
    expect(await judge(`<button onclick="window.location.href='/emergencies/funding'" role="tab"><span><a class="nav-link" href="/emergencies/funding">Funding</a></span></button>`)).toBe('pass');
  });

  it.each([
    `<div class="cpr-button" onclick="window.location.href = 'https://data.who.int/offices';">BROWSE ALL WHO OFFICES</div>`,
    `<button onclick="window.location.href='/emergencies/funding'"><a href="/emergencies/partners">Partners</a></button>`,
    `<button onclick="window.location.href='/emergencies/funding'"><a href="#">Funding</a></button>`,
  ])('still fails %s', async (body) => {
    expect(await judge(body)).toBe('fail');
  });
});

describe('links-invalid', () => {
  it('leaves an element that says it is a button alone', async () => {
    const result = await run(invalidLinksRule, page('https://www.ikea.com/gb/en/p/x/', '<a href="#" role="button" aria-label="Show measurements">Measurements</a>'));
    expect(result.status).toBe('pass');
  });

  it('still warns on one that does not', async () => {
    const result = await run(invalidLinksRule, page('https://www.ikea.com/gb/en/p/x/', '<a href="#">Offers</a><a href="javascript:void(0)">Menu</a>'));
    expect(result.status).not.toBe('pass');
  });
});

describe('links-tel-mailto', () => {
  it('accepts a share link that leaves the address to the visitor (RFC 6068)', async () => {
    const context = page('https://www.webtekno.com/a.html', '<a href="mailto:?subject=Haber&body=https://www.webtekno.com/a.html">E-posta</a>');
    expect((await run(telMailtoRule, context)).status).toBe('pass');
  });

  it.each(['mailto:', 'mailto:?', 'mailto:?subject=', 'mailto:info@'])('still reports %s', async (href) => {
    expect((await run(telMailtoRule, page('https://www.webtekno.com/', `<a href="${href}">Mail</a>`))).status).not.toBe('pass');
  });
});

describe('links-nofollow-internal', () => {
  const SHOP = 'https://shop.test/shop/';

  it('leaves links that lead to nothing for search alone', async () => {
    const context = page(
      SHOP,
      `<a rel="nofollow" href="?add-to-cart=740">Add to basket</a>
       <a rel="nofollow" href="https://shop.test/shop/?add-to-cart=741">Add to basket</a>
       <a rel="nofollow" id="cancel" href="https://shop.test/shop/#respond">Cancel reply</a>
       <a rel="nofollow" href="/gb/en/profile/login/">Log in</a>
       <a rel="nofollow" href="/gb/en/shoppingbag/">Bag</a>`,
      { robotsTxtContent: 'User-agent: *\nDisallow: /*/shoppingbag/' }
    );
    expect(await run(nofollowInternalRule, context)).toMatchObject({ status: 'pass', details: { links: [] } });
  });

  it('still reports a nofollowed link to a page, beside the others', async () => {
    const context = page(SHOP, '<a rel="nofollow" href="/product/bulbasaur/">Bulbasaur</a><a rel="nofollow" href="/basket/">Basket</a>');
    expect(await run(nofollowInternalRule, context)).toMatchObject({
      status: 'warn',
      message: '1 internal link carries rel=nofollow',
      details: { links: [{ href: '/product/bulbasaur/' }], notForCrawlers: 1 },
    });
  });

  it('still reports an article below an account page, and a filter address', async () => {
    const context = page(SHOP, '<a rel="nofollow" href="/account/how-to-close">How to close it</a><a rel="nofollow" href="/shop/?colour=red">Red</a>');
    expect(await run(nofollowInternalRule, context)).toMatchObject({ status: 'warn', details: { linkCount: 2 } });
  });

  it('counts every link, though it lists eight', async () => {
    const links = Array.from({ length: 12 }, (_, n) => `<a rel="nofollow" href="/product/${n}-x/">P</a>`).join('');
    const result = await run(nofollowInternalRule, page(SHOP, links));
    expect(result.message).toBe('12 internal links carry rel=nofollow');
    expect(result.details?.links).toHaveLength(8);
  });
});

describe('links-external-redirect', () => {
  const PAGE = 'https://angular.dev/guide/forms';
  const judge = (from: string, to: string, status = 200) => {
    const answer: UrlInfo = { url: from, finalUrl: to, status, headers: {}, contentType: null, contentLength: null, verdict: 'ok' };
    const externalLinks = { enabled: true, results: new Map([[from, answer]]), notChecked: new Set<string>(), linkedFrom: new Map() };
    return run(externalRedirectRule, page(PAGE, `<a href="${from.replaceAll('&', '&amp;')}">x</a>`, { externalLinks }));
  };

  it.each([
    ['a sign-in that leads back', 'https://github.com/angular/angular/edit/main/forms.md', 'https://github.com/login?return_to=https%3A%2F%2Fgithub.com%2Fangular%2Fangular%2Fedit%2Fmain%2Fforms.md'],
    ['the Google sign-in', 'https://docs.google.com/forms/d/1/edit', 'https://accounts.google.com/v3/signin/identifier?continue=https%3A%2F%2Fdocs.google.com%2Fforms%2Fd%2F1%2Fedit'],
    ['a visit id', 'https://blog.angular.dev/v22', 'https://blog.angular.dev/v22?gi=ab12cd'],
    ['a share form', `https://www.facebook.com/sharer/sharer.php?u=${PAGE}`, `https://www.facebook.com/share_channel/?link=${encodeURIComponent(PAGE)}`],
  ])('does not offer %s as the new address', async (_, from, to) => {
    expect(await judge(from, to)).toMatchObject({ status: 'pass', details: { redirectedForThisVisit: 1 } });
  });

  it.each([
    ['another path', 'https://blog.test/old', 'https://blog.test/new?gi=ab12cd'],
    ['another host', 'https://twitter.com/angular', 'https://x.com/angular'],
    ['parameters that were dropped', 'https://blog.test/p?id=4', 'https://blog.test/p'],
    ['a sign-in page that moved', 'https://app.test/login', 'https://app.test/sign-in'],
  ])('still lists %s', async (_, from, to) => {
    expect(await judge(from, to)).toMatchObject({ status: 'warn', details: { redirects: [{ url: from, finalUrl: to }] } });
  });
});

describe('the inbound rules', () => {
  const ORIGIN = 'https://site.test';
  /** A crawl of ten pages in which `url` has these links in, and which left `unread` linked pages unread */
  function linked(url: string, edge: Partial<InboundEdge>, unread = 0, body = ''): AuditContext {
    const context = page(url, body);
    const from = `${ORIGIN}/start-here`;
    const crawled = [url, from, ...Array.from({ length: 8 }, (_, n) => `${ORIGIN}/article-${n}`)];
    const left = Array.from({ length: unread }, (_, n) => `${ORIGIN}/unread-${n}`);
    context.site = {
      entryUrl: `${ORIGIN}/elsewhere`,
      pageCount: crawled.length,
      depthByUrl: new Map(),
      inboundLinksByUrl: new Map([url, ...left].map((to) => [to, new Set([from])])),
      outboundLinksByUrl: new Map(),
      inboundEdgesByUrl: new Map([[url, [{ from, nofollow: false, anchor: 'Read more', chrome: true, ...edge }]]]),
      pages: new Map(crawled.map((at) => [at, { statusCode: 200, noindex: false, nofollow: false, disallowed: false, hreflangOut: {} }])),
      normalize: (at: string) => at,
    } as unknown as SiteContext;
    return context;
  }

  it.each([
    ['the front page of a country', `${ORIGIN}/gb/en/`],
    ['the front page by its file name', `${ORIGIN}/index.html`],
    ['page 2 of a list', `${ORIGIN}/shop/page/2/`],
    ['page 3 of a list, by its file name', `${ORIGIN}/shop/page/3/index.html`],
    ['the sign-in page', `${ORIGIN}/account/login/`],
  ])('do not ask for body links to %s', async (_, url) => {
    expect((await run(chromeInboundRule, linked(url, {}))).status).toBe('pass');
  });

  it.each([`${ORIGIN}/shop/page/2/`, `${ORIGIN}/gb/en/`])('do not ask for words where a number or a logo links: %s', async (url) => {
    expect((await run(inboundAnchorTextRule, linked(url, { anchor: 'next' }))).status).toBe('pass');
  });

  it.each([`${ORIGIN}/pricing`, `${ORIGIN}/account/how-to-close`, `${ORIGIN}/gb/sofas`, `${ORIGIN}/en/ai/`])('still warn on %s', async (url) => {
    const chrome = await run(chromeInboundRule, linked(url, {}));
    expect(chrome.status).toBe('warn');
    expect(chrome.advisory).toBeUndefined();
    expect((await run(inboundAnchorTextRule, linked(url, { anchor: 'click here' }))).status).toBe('warn');
  });

  it('do not ask for body links to a page that only leads on to another', async () => {
    const refresh = '<meta http-equiv="refresh" content="0; url=/overview">';
    expect((await run(chromeInboundRule, linked(`${ORIGIN}/docs`, {}, 0, refresh))).status).toBe('pass');
    // One that reloads itself every five minutes is a page like any other
    expect((await run(chromeInboundRule, linked(`${ORIGIN}/docs`, {}, 0, '<meta http-equiv="refresh" content="300">'))).status).toBe('warn');
  });

  it.each([
    ['links-weak-inbound', weakInboundRule, {}],
    ['links-chrome-inbound', chromeInboundRule, {}],
    ['links-inbound-anchor-text', inboundAnchorTextRule, { anchor: 'click here' }],
  ] as const)('%s counts against the score only when the crawl read what it found', async (_, rule, edge) => {
    const cut = await run(rule, linked(`${ORIGIN}/pricing`, edge, 30));
    expect(cut).toMatchObject({ status: 'warn', advisory: true, details: { unreadPages: 30 } });
    expect(cut.message).toContain('30 linked pages were not read');
    // One page of ten unread is no reason to hold the finding back
    const whole = await run(rule, linked(`${ORIGIN}/pricing`, edge, 1));
    expect(whole.status).toBe('warn');
    expect(whole.advisory).toBeUndefined();
  });

  it('do not call a name generic because it leads to one page under several addresses', async () => {
    const at = (path: string) => `${ORIGIN}${path}`;
    const judge = async (canonicals: Record<string, string>) => {
      const context = linked(at('/europe/home?v=welcome'), { anchor: 'Europe' });
      const site = context.site!;
      const own = site.inboundEdgesByUrl!.get(context.url)!;
      for (const url of [at('/europe/home'), at('/regions/europe')]) site.inboundEdgesByUrl!.set(url, own);
      for (const [url, canonical] of Object.entries(canonicals)) site.pages!.set(at(url), { ...site.pages!.get(at('/start-here'))!, canonical: at(canonical) });
      return (await run(inboundAnchorTextRule, context)).status;
    };
    expect(await judge({ '/europe/home': '/europe', '/europe/home?v=welcome': '/europe' })).toBe('pass');
    // Three pages by one name: it tells none of them apart
    expect(await judge({ '/europe/home': '/europe/home', '/europe/home?v=welcome': '/europe/home?v=welcome' })).toBe('warn');
  });
});
