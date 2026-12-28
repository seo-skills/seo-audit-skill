import { describe, expect, it } from 'vitest';
import type { SiteContext } from '../../types.js';
import { createTestContext } from '../../testing/test-context.js';
import { redirectTypeRule } from './type.js';

const judge = (from: string, to: string, statusCode = 302) =>
  redirectTypeRule.run(createTestContext('', { url: from, finalUrl: to, redirectChain: [{ url: from, statusCode }, { url: to, statusCode: 200 }] }));

describe('redirect-type, on a page that sends each visitor to their language', () => {
  it.each([
    ['https://www.mozilla.org/privacy/', 'https://www.mozilla.org/en-US/privacy/'],
    ['https://www.mozilla.org/', 'https://www.mozilla.org/tr/'],
    ['https://blog.test/a', 'https://blog.test/zh-Hans/a/'],
  ])('takes a temporary redirect from %s to %s for the right kind', async (from, to) => {
    expect(await judge(from, to)).toMatchObject({ status: 'pass', details: { type: 'language' } });
  });

  it.each([
    ['another page of a language', 'https://www.mozilla.org/privacy/', 'https://www.mozilla.org/en-US/legal/'],
    ['another host', 'https://www.mozilla.org/', 'https://www.firefox.com/en-US/'],
    ['a folder that is no language', 'https://blog.test/a', 'https://blog.test/new/a'],
  ])('still warns on one to %s', async (_, from, to) => {
    expect((await judge(from, to)).status).toBe('warn');
  });

  it('does not say that nothing redirects where another form of the address did', async () => {
    const [from, to] = ['https://www.unicef.org/supply', 'https://www.unicef.org/supply/'];
    const site = { entryUrl: 'https://www.unicef.org/', normalize: (url: string) => url.replace(/\/$/, '') } as unknown as SiteContext;
    const redirectChain = [{ url: from, statusCode: 301 }, { url: to, statusCode: 200 }];
    expect(await redirectTypeRule.run(createTestContext('', { url: from, finalUrl: to, redirectChain, site }))).toMatchObject({
      status: 'pass',
      message: "The page's own address does not redirect",
      details: { otherForm: { url: from, statusCode: 301 } },
    });
  });
});
