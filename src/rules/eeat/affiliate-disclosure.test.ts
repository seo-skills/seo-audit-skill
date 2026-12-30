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
    'https://host.example/?ref=jane42',
  ])('counts %s', async (href) => {
    const result = await run(link(href));
    expect(result.status).toBe('warn');
    expect(result.message).toMatch(/^1 affiliate link/);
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
