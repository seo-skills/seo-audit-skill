/** Share tags, profiles and buttons in the forms sites write them */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { socialMetaMultipleRule } from './meta-multiple.js';
import { ogTitleRule } from './og-title.js';
import { tagsInBodyRule } from './tags-in-body.js';
import { twitterAttributeRule } from './twitter-attribute.js';
import { twitterCardRule } from './twitter-card.js';

const page = (head: string, body = '', url = 'https://example.com/blog/a-post') => createTestContext(`<html><head>${head}</head><body>${body}</body></html>`, { url });

afterEach(() => vi.unstubAllGlobals());

describe('share tags in the body of a page streamed by Next.js', () => {
  const TAGS = '<meta property="og:title" content="T"><meta name="twitter:card" content="summary">';
  const STREAM = '<script>self.__next_f.push([1,"x"])</script>';

  it('are not measured, for preview readers may get them in the head', async () => {
    for (const rule of [ogTitleRule, twitterCardRule]) {
      expect(await rule.run(page('', TAGS + STREAM))).toMatchObject({ status: 'not-measured', reason: 'could-not-verify' });
      expect((await rule.run(page('', TAGS))).status).toBe('fail');
      expect((await rule.run(page('', STREAM))).status).toBe('fail');
    }
  });

  it('are listed without the claim that no preview reads them', async () => {
    expect((await tagsInBodyRule.run(page('', TAGS + STREAM))).message).toContain('in <head> to the preview readers');
    expect((await tagsInBodyRule.run(page('', TAGS))).message).toContain('where share previews do not read them');
  });
});

describe('social-meta-multiple', () => {
  const twice = (key: string) => page(`<meta property="${key}" content="https://a.test"><meta property="${key}" content="https://b.test">`);

  it('lets og:see_also name several pages', async () => {
    expect((await socialMetaMultipleRule.run(twice('og:see_also'))).status).toBe('pass');
    expect((await socialMetaMultipleRule.run(twice('og:title'))).status).toBe('warn');
  });
});

describe('social-twitter-attribute', () => {
  it('names only the tags that name= does not declare', async () => {
    const both = '<meta name="twitter:card" property="twitter:card" content="summary">';
    expect((await twitterAttributeRule.run(page(both))).status).toBe('pass');
    expect((await twitterAttributeRule.run(page(`${both}<meta name="site" property="twitter:site" content="@acme">`))).details?.properties).toEqual(['twitter:site']);
  });
});
