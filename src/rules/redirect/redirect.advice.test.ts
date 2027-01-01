import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { brokenRedirectRule } from './broken.js';
import { caseNormalizationRule } from './case-normalization.js';
import { redirectTypeRule } from './type.js';

const redirected = (from: string, to: string, first = 302, last = 200, html = '') =>
  createTestContext(html, { url: from, finalUrl: to, statusCode: last, redirectChain: [{ url: from, statusCode: first }, { url: to, statusCode: last }] });

describe('redirect-type: a temporary redirect that a permanent one would not cure', () => {
  it.each([
    ['https://shop.test/en-jp/pages/shop', 'https://shop.test/en-eu/pages/shop', 'other-language'],
    ['https://shop.test/en-sg', 'https://shop.test/en-eu', 'other-language'],
    ['https://shop.test/en/news/old', 'https://shop.test/tr', 'homepage'],
    ['https://shop.test/a/b', 'https://shop.test/', 'homepage'],
    ['https://shop.test/old', 'https://shop.test/new', 'temporary'],
    ['https://shop.test/en/a', 'https://shop.test/tr/b', 'temporary'],
  ])('%s to %s', async (from, to, type) => {
    const result = await redirectTypeRule.run(redirected(from, to));
    expect(result).toMatchObject({ status: 'warn', details: { type } });
    expect(/use 301/.test(result.message)).toBe(type === 'temporary');
  });
});

describe('redirect-broken: bot protection at the end', () => {
  const [from, to] = ['https://shop.test/a', 'https://shop.test/b'];

  it('is not the answer a visitor gets', async () => {
    expect(await brokenRedirectRule.run(redirected(from, to, 301, 403, '<script>window._cf_chl_opt = {}</script>'))).toMatchObject({ status: 'not-measured' });
  });

  it('an error of the site still fails', async () => {
    expect((await brokenRedirectRule.run(redirected(from, to, 301, 403, '<h1>Forbidden</h1>'))).status).toBe('fail');
  });
});

describe('redirect-case-normalization: a canonical that redirects here', () => {
  const canonical = '<link rel="canonical" href="https://shop.test/On-Focus">';

  it('is told to name the served address', async () => {
    const result = await caseNormalizationRule.run(redirected('https://shop.test/On-Focus', 'https://shop.test/on-focus', 301, 200, canonical));
    expect(result).toMatchObject({ status: 'warn', message: expect.stringContaining('redirects to this one') });
  });

  it('without that redirect the server is told to redirect', async () => {
    const result = await caseNormalizationRule.run(createTestContext(canonical, { url: 'https://shop.test/on-focus' }));
    expect(result).toMatchObject({ status: 'warn', message: expect.stringContaining('add a case-normalization redirect') });
  });
});
