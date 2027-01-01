import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { affiliateDisclosureRule } from './affiliate-disclosure.js';

const run = (body: string) =>
  affiliateDisclosureRule.run(createTestContext(`<html><body><main><p>What we read.</p>${body}</main></body></html>`, { url: 'https://www.shoptest.com/post' }));
const link = (href: string, attributes = '') => `<a ${attributes} href="${href.replace(/&/g, '&amp;')}">Read</a>`;

describe('eeat-affiliate-disclosure: which links earn a commission', () => {
  it.each([
    ['the number of a person', 'https://uni.example/profile?pid=1461'],
    ['the number of an article', 'https://journal.example/view?aid=88'],
    ['a tag in a blog', 'https://blog.example/?tag=paris'],
    ['a click passed on', 'https://mail.example/browser?clickId=751A&tracking=9'],
    ['letters of a network in another name', 'https://www.ridecj.com/'],
    ['a network named in a shared address', 'https://social.example/share?url=https%3A%2F%2Fnews.example%2Fimpact.com'],
    ['a short address, which does not say whether a partner is paid', 'https://amzn.to/3abc'],
    ['a book in a shop, without a tag', 'https://www.amazon.com/Book/dp/0060891548/ref=sr_1_1'],
    ['the cloud of the same company', 'https://aws.amazon.com/lambda/?ref=x'],
    ['the name of the site that links', 'https://tool.example/?ref=shoptest-directory'],
    ['a place on the page', 'https://tool.example/?ref=sidebar'],
    ['the source of a ticket', 'https://www.eventbrite.com/e/1?aff=website'],
    ['another host of the owner', 'https://forum.shoptest.com/?ref=x12'],
  ])('leaves out %s', async (_, href) => {
    expect((await run(link(href, 'rel="nofollow"'))).status).toBe('pass');
  });

  it.each([
    'https://www.amazon.com/dp/B0?tag=jane-20',
    'https://www.amazon.com/exec/obidos/ASIN/B0/jane-20',
    'https://www.awin1.com/cread.php?awinmid=1',
    'https://www.booking.com/hotel/x.html?aid=1190687',
    'https://bookshop.org/books/x?aid=572',
    'https://host.example/?aff=7',
  ])('counts %s', async (href) => {
    const result = await run(link(href));
    expect(result.status).toBe('warn');
    expect(result.message).toMatch(/^1 affiliate link/);
  });

  it('does not know what a "ref" parameter alone is for, and names the link', async () => {
    const result = await run(link('https://host.example/?ref=jane42'));
    expect(result).toMatchObject({ status: 'not-measured', reason: 'could-not-verify', details: { refLinks: ['https://host.example/?ref=jane42'] } });
    expect(result.message).toContain('https://host.example/?ref=jane42');
    // Beside an affiliate's link it is one more, and a mark of payment on the link itself settles it
    expect((await run(link('https://host.example/?ref=jane42') + link('https://host.example/?aff=7'))).message).toMatch(/^2 affiliate links/);
    expect((await run(link('https://host.example/?ref=jane42', 'rel="sponsored"'))).status).toBe('warn');
  });

  it('calls a link with rel="sponsored" alone sponsored, and does not ask to declare a commission', async () => {
    const result = await run(link('https://host.example/', 'rel="sponsored"'));
    expect(result.status).toBe('warn');
    expect(result.message).toMatch(/^1 sponsored link/);
    expect(JSON.stringify(result.details)).not.toMatch(/commission/);
  });

  it.each(['Beim Kauf erhalten wir eine Provision.', 'Bu içerik Firma iş birliğiyle hazırlanmıştır.'])('reads the disclosure "%s"', async (text) => {
    expect((await run(`${link('https://host.example/?aff=7')}<p>${text}</p>`)).status).toBe('pass');
  });
});

describe('eeat-affiliate-disclosure: the signature of whoever built the site', () => {
  it.each(['https://studio.example/?utm_source=footer_www.shoptest.com', 'https://studio.example?utm_source=shoptest.com&utm_campaign=shoptest.com-footer'])('is no paid link: %s', async (href) => {
    expect((await run(link(href, 'rel="sponsored"'))).status).toBe('pass');
  });

  it.each([
    ['no word on the footer', 'https://sponsor.example/?utm_source=shoptest'],
    ['another site named beside the footer', 'https://sponsor.example/?utm_source=footer_www.notshoptest.com'],
    ['the footer and the site in two values', 'https://sponsor.example/?utm_source=shoptest.com&utm_medium=footer'],
    ['a page of its own', 'https://sponsor.example/offer?utm_source=footer_www.shoptest.com'],
    ['a value that is no campaign', 'https://sponsor.example/?from=footer_www.shoptest.com'],
    ['the address of a network', 'https://www.awin1.com/?utm_source=footer_www.shoptest.com'],
  ])('still counts one with %s', async (_, href) => {
    expect((await run(link(href, 'rel="sponsored"'))).status).toBe('warn');
  });
});

describe('eeat-affiliate-disclosure: a site that speaks of itself by its name', () => {
  const beside = async (text: string) => (await run(`${link('https://bookshop.org/books/x?aid=572')}<p>${text}</p>`)).status;

  it.each([
    'Example Review receives a small percentage commission from sales made via the links.',
    'Shop Test earns an affiliate commission.',
    'The magazine earns 4.5% commission on books.',
    'Example Review receives a commission on every sale.',
    'Example Review receives commission from qualifying purchases.',
  ])('FIXED is a disclosure: %s', async (text) => {
    expect(await beside(text)).toBe('pass');
  });

  it.each([
    'The shop receives your payment (less a commission) by bank transfer.',
    'Each partner earns a 10% commission.',
    'She receives a commission from the city for a mural.',
    'The bank receives the money. A small commission applies.',
  ])('is none in: %s', async (text) => {
    expect(await beside(text)).toBe('warn');
  });
});
