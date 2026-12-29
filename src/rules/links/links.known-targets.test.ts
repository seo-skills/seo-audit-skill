/**
 * Link rules on links whose target the page or the visit explains: a card made
 * clickable around its link, a basket that is empty, a site's own other hosts.
 */
import * as cheerio from 'cheerio';
import { describe, expect, it } from 'vitest';
import type { AuditContext, InboundEdge, RuleResult } from '../../types.js';
import type { UrlInfo } from '../../net/url-service.js';
import { createAuditContext } from '../../crawler/fetcher.js';
import { createTestSite } from '../../testing/test-context.js';
import { externalCountRule } from './external-count.js';
import { inboundAnchorTextRule } from './inbound-anchor-text.js';
import { invalidLinksRule } from './invalid-links.js';
import { nofollowAppropriateRule } from './nofollow-appropriate.js';
import { onclickRule } from './onclick.js';
import { redirectChainsRule } from './redirect-chains.js';

const HOME = 'https://shop.test/';

function page(body: string, more: Partial<AuditContext> = {}, url = HOME): AuditContext {
  const html = `<html><head></head><body>${body}</body></html>`;
  const read = createAuditContext(url, { html, $: cheerio.load(html), headers: {}, statusCode: 200, responseTime: 1 } as Parameters<typeof createAuditContext>[1]);
  return { ...read, ...more };
}

const run = async (rule: { run(context: AuditContext): RuleResult | Promise<RuleResult> }, context: AuditContext) => rule.run(context);

describe('links-onclick', () => {
  const card = (handler: string) => `<div onclick="${handler}">Lamp</div>`;

  it.each([
    ['a card whose address another link names', `${card("window.location='/lamp'")}<h3><a href="/lamp/">Lamp</a></h3>`],
    ['location.assign', `${card("location.assign('/lamp');")}<a href="/lamp#sizes">Lamp</a>`],
    ['two addresses, both linked', `${card("if (x) { location.href='/a' } else { location.href='/b' }")}<a href="/a">A</a><a href="/b">B</a>`],
  ])('passes %s', async (_, body) => {
    expect((await run(onclickRule, page(body))).status).toBe('pass');
  });

  it('FIXED does not take a reload for a link', async () => {
    expect((await run(onclickRule, page(card('location.reload()')))).status).toBe('pass');
    expect((await run(onclickRule, page(card('window.location.reload(true); return false;')))).status).toBe('pass');
    expect((await run(onclickRule, page(card("location.reload(); location.href='/lamp'")))).status).not.toBe('pass');
  });

  it.each([
    ['an address no link names', `${card("window.location='/lamp'")}<a href="/chair">Chair</a>`],
    ['an address put together with a variable', `${card("window.location='/lamp'+id")}<a href="/lamp">Lamps</a>`],
    ['one linked address and one that is not', `${card("if (x) { location.href='/a' } else { location.href='/b' }")}<a href="/a">A</a>`],
    ['another query', `${card("location.href='/lamp?size=2'")}<a href="/lamp">Lamp</a>`],
  ])('fails %s', async (_, body) => {
    expect((await run(onclickRule, page(body))).status).toBe('fail');
  });
});

describe('links-redirect-chains', () => {
  const answering = (from: string, status: number, to: string): AuditContext['urls'] => {
    const info = (url: string, code: number, finalUrl: string, location?: string) =>
      ({ url, finalUrl, status: code, headers: {}, contentType: null, contentLength: null, verdict: 'ok', ...(location && { location }) }) as UrlInfo;
    return {
      firstHop: async (url: string) => (url === from ? info(url, status, url, to) : info(url, 200, url)),
      status: async (url: string) => info(url, 200, url === from ? to : url),
    } as unknown as AuditContext['urls'];
  };
  const judge = (status: number, to: string) =>
    run(redirectChainsRule, page('<a href="/order">Pay</a>', { urls: answering(`${HOME}order`, status, `${HOME}${to}`) }));

  it.each(['basket', 'uye-girisi-sayfasi'])('does not report a checkout that sends this visit to /%s', async (to) => {
    expect(await judge(302, to)).toMatchObject({ status: 'pass', details: { redirectedForThisVisit: 1 } });
  });

  it('reports a basket that moved for good, and a temporary redirect to a page for everyone', async () => {
    expect((await judge(301, 'basket')).status).toBe('warn');
    expect((await judge(302, 'offers')).status).toBe('warn');
  });
});

describe('links-inbound-anchor-text', () => {
  async function linkedAs(anchor: string, addresses: string[]): Promise<RuleResult> {
    const { site, contexts } = await createTestSite([
      { url: HOME, html: '<h1>Shop</h1>' },
      ...addresses.map((url) => ({ url, html: '<h1>Page</h1>' })),
    ]);
    const edge: InboundEdge = { from: HOME, nofollow: false, anchor, chrome: false };
    site.inboundEdgesByUrl = new Map(addresses.map((url) => [url, [edge]]));
    site.outboundLinksByUrl.set(HOME, new Set(addresses));
    return run(inboundAnchorTextRule, contexts.get(addresses[0])!);
  }
  const NOTES = [`${HOME}v1`, `${HOME}v2`, `${HOME}v3`];

  it('says that a text is shared, not generic, and names the other pages', async () => {
    const result = await linkedAs('Notes', NOTES);
    expect(result).toMatchObject({ status: 'warn', details: { sharedAnchorCount: 1, genericAnchors: [{ alsoLeadsTo: [NOTES[1], NOTES[2]], otherPages: 2 }] } });
    expect(result.message).toContain(`"Notes" leads to 2 others from ${HOME}`);
    expect(result.message).not.toContain('generic');
  });

  it('keeps its words for "click here"', async () => {
    const result = await linkedAs('click here', NOTES.slice(0, 1));
    expect(result.message).toContain('uses generic anchor text');
    expect(result.details).not.toHaveProperty('sharedAnchorCount');
  });
});

describe('links-external-count', () => {
  const links = (count: number, host: (n: number) => string) => Array.from({ length: count }, (_, n) => `<a href="https://${host(n)}/p${n}">${n}</a>`).join('');

  it("does not count the site's own other hosts", async () => {
    const result = await run(externalCountRule, page(links(90, (n) => `l${n}.shop.test`) + links(20, () => 'other.test')));
    expect(result).toMatchObject({ status: 'pass', details: { externalLinkCount: 20, ownDomainLinks: 90 } });
  });

  it('counts other owners under a shared suffix', async () => {
    const result = await run(externalCountRule, page(links(101, (n) => `u${n}.github.io`), {}, 'https://me.github.io/'));
    expect(result).toMatchObject({ status: 'warn', details: { externalLinkCount: 101 } });
  });
});

describe('links-invalid', () => {
  it('leaves out a "#" link that names the page itself, and no other', async () => {
    const heading = '<h1>Getting help<a class="headerlink" href="#getting-help">¶</a></h1>';
    expect(await run(invalidLinksRule, page(`${heading}<a href="#">Getting help</a>`))).toMatchObject({ status: 'pass', details: { linksToThisPage: 1 } });
    expect(await run(invalidLinksRule, page(`${heading}<a href="#">Getting help</a><a href="#">Menu</a><a href="javascript:void(0)">Getting help</a>`))).toMatchObject({
      status: 'warn',
      details: { invalidCount: 2 },
    });
  });
});

describe('links-nofollow-appropriate', () => {
  it.each(['Sponsorlu bağlantı', 'Reklam: Lamba', 'Anzeige: Lampe', 'Gesponserter Beitrag', 'Contenu sponsorisé'])('reads the paid label "%s"', async (text) => {
    expect((await run(nofollowAppropriateRule, page(`<a href="https://other.test/">${text}</a>`))).status).toBe('warn');
  });

  it.each(['Reklam ajansı', 'Anzeigen verwalten', 'Reklam'])('takes "%s" for a topic', async (text) => {
    expect((await run(nofollowAppropriateRule, page(`<a href="https://other.test/">${text}</a>`))).status).toBe('pass');
  });
});
