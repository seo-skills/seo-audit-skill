import { describe, expect, it } from 'vitest';
import * as cheerio from 'cheerio';
import { createAuditContext } from '../../crawler/fetcher.js';
import { excessiveRule } from './excessive.js';

const URL_ = 'https://example.com/docs/api';
const links = (count: number, href: (i: number) => string) => Array.from({ length: count }, (_, i) => `<a href="${href(i)}">n${i}</a>`).join('');
const judge = async (body: string, url = URL_, finalUrl?: string) => {
  const html = `<html><body>${body}</body></html>`;
  return excessiveRule.run(createAuditContext(url, { html, $: cheerio.load(html), headers: {}, statusCode: 200, responseTime: 1, ...(finalUrl && { finalUrl }) } as Parameters<typeof createAuditContext>[1]));
};

describe('links-excessive', () => {
  it('counts the links to places on the page itself apart', async () => {
    expect(await judge(links(1500, (i) => `#f${i}`) + links(7, (i) => `/p${i}`))).toMatchObject({
      status: 'pass',
      message: 'Page has 7 links, and 1500 links to places on the page itself, within recommended limits',
      details: { totalLinks: 1507, samePageLinks: 1500 },
    });
    expect((await judge(links(1500, (i) => `${URL_}#f${i}`))).status).toBe('pass');
    expect((await judge(links(1500, (i) => `#f${i}`), 'https://example.com/old', URL_)).status).toBe('pass');
  });

  it('still warns above 1,000 links to other addresses and fails above 3,000', async () => {
    expect(await judge(links(1001, (i) => `/p${i}`))).toMatchObject({ status: 'warn', details: { totalLinks: 1001, threshold: 1000 } });
    expect(await judge(links(3001, (i) => `/p${i}`))).toMatchObject({ status: 'fail', details: { totalLinks: 3001, threshold: 3000 } });
    expect((await judge(links(1000, (i) => `/p${i}`))).status).toBe('pass');
    // A place on another page, and the page without a place
    expect((await judge(links(1001, (i) => `/other#f${i}`))).status).toBe('warn');
    expect((await judge(links(1001, () => URL_))).status).toBe('warn');
  });

  it('does not speak of authority', async () => {
    const { message, details } = await judge(links(1001, (i) => `/p${i}`) + links(3, (i) => `#f${i}`));
    expect(message).toBe('Page has 1001 links, and 3 links to places on the page itself; more than 1000 to other addresses is more than a visitor looks through');
    expect(String(details?.recommendation)).not.toMatch(/authority|PageRank/i);
  });
});
