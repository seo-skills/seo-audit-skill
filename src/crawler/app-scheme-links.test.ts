/** An address that opens an app may name the site's host and is still no page of the site */
import { expect, it } from 'vitest';
import * as cheerio from 'cheerio';
import { createTestContext } from '../testing/test-context.js';
import { externalCountRule } from '../rules/links/external-count.js';
import { trailingSlashRule } from '../rules/technical/trailing-slash.js';
import { createAuditContext } from './fetcher.js';

const APPS = ['podcast', 'downcast', 'instacast', 'webcal', 'feed', 'intent'];
const html = `<body>${APPS.map((scheme) => `<a href="${scheme}://example.com/feed/mp3">${scheme}</a>`).join('')}<a href="/feed/mp3/">Feed</a><a href="http://example.com/old">Old</a></body>`;
const read = () =>
  createAuditContext('https://example.com/', {
    html,
    $: cheerio.load(html),
    headers: {},
    statusCode: 200,
    responseTime: 1,
    cookies: [],
    redirectChain: [],
  } as unknown as Parameters<typeof createAuditContext>[1]);

it('lists only web addresses as links within the site', () => {
  const internal = read().links.filter((link) => link.isInternal).map((link) => link.href);
  expect(internal).toEqual(['https://example.com/feed/mp3/', 'http://example.com/old']);
});

it('no path is linked in two forms by an app link', async () => {
  expect((await trailingSlashRule.run(read())).status).toBe('pass');
});

it('an app link is no external link either', async () => {
  const links = Array.from({ length: 101 }, (_, i) => ({ href: `whatsapp://send?text=${i}`, text: 'x', isInternal: false, isNoFollow: false }));
  expect(await externalCountRule.run(createTestContext('', { links }))).toMatchObject({ status: 'pass', details: { externalLinkCount: 0 } });
  const web = links.map((link, i) => ({ ...link, href: `https://site-${i}.test/` }));
  expect(await externalCountRule.run(createTestContext('', { links: web }))).toMatchObject({ status: 'warn', details: { externalLinkCount: 101 } });
});
