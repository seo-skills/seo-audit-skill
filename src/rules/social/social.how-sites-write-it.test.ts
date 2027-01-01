/** Share tags, profiles and buttons in the forms sites write them */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestContext, createTestSite } from '../../testing/test-context.js';
import { getFixSuggestion } from '../../reporters/fix-suggestions.js';
import { duplicateOgRule } from './duplicate-og.js';
import { png } from './image-fixtures.js';
import { socialMetaMultipleRule } from './meta-multiple.js';
import { ogImageSizeRule } from './og-image-size.js';
import { ogTitleRule } from './og-title.js';
import { shareButtonsRule } from './share-buttons.js';
import { socialProfilesRule } from './social-profiles.js';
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

describe('social-og-image-size', () => {
  const advice = async (width: number, height: number) => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(png(width, height), { headers: { 'content-type': 'image/png' } })));
    const context = page('<meta property="og:image" content="https://example.com/i.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">');
    return (await ogImageSizeRule.run(context)).details?.recommendation;
  };

  it('asks for another image where the declared size is not the trouble', async () => {
    expect(await advice(149, 100)).toContain('too small for a share card');
    expect(await advice(1200, 600)).toBe('Set og:image:width to 1200 and og:image:height to 600.');
  });
});

describe('the advice for a share image', () => {
  it('names the shape the check asks for', () => expect(getFixSuggestion('social-og-image-reachable')).toContain('1.91:1'));
});

describe('social-profiles', () => {
  const found = async (href: string) => (await socialProfilesRule.run(page('', `<footer><a href="${href}">us</a></footer>`))).details?.profileCount;

  it('knows a company page by its tabs, and an account by its id', async () => {
    for (const href of ['https://www.linkedin.com/company/acme/home/', 'https://linkedin.com/company/acme/about', 'https://bsky.app/profile/did:plc:oxl6rqp53w7m']) expect([href, await found(href)]).toEqual([href, 1]);
  });

  it('still takes a post for no profile', async () => {
    for (const href of ['https://www.linkedin.com/posts/acme_news-1', 'https://www.linkedin.com/company/acme/jobs/1', 'https://bsky.app/profile/did:plc:oxl6/post/3k']) expect([href, await found(href)]).toEqual([href, 0]);
  });
});

describe('social-share-buttons', () => {
  const status = async (body: string) => (await shareButtonsRule.run(page('', body))).status;

  it('finds the buttons a script finds by an attribute', async () => {
    expect(await status('<a href="#" class="blog-x" data-selector="custom-share-link" data-type="x">X</a>')).toBe('pass');
    expect(await status('<button data-social-sharing-x>X</button>')).toBe('pass');
    expect(await status('<div data-behavior="socialSharing"><button>X</button></div>')).toBe('pass');
  });

  it('still reports a post without any', async () => {
    const unshared = async (body: string) => (await shareButtonsRule.run(page('<meta property="og:type" content="article"><meta property="article:published_time" content="2026-01-02">', body))).status;
    for (const body of ['<div data-selector="shareholder-list"><a href="/a">A</a></div>', '<button data-enable-share="0">Menu</button>', '<div data-share-count="3"><a href="/a">A</a></div>', '<a href="https://www.facebook.com/share/19vRfPzFEt/">Me</a>']) {
      expect([body, await unshared(body)]).toEqual([body, 'warn']);
    }
  });
});

describe('social-duplicate-og', () => {
  const alternates = (paths: string[]) => paths.map((path) => `<link rel="alternate" hreflang="en-${path.slice(1, 3)}" href="https://shop.test${path}">`).join('');
  const shop = (path: string, head = '') => ({ url: `https://shop.test${path}`, html: `<html lang="en"><head><meta property="og:title" content="Cases">${head}</head><body>${path}</body></html>` });

  it('leaves out versions for another region, and a slash written twice', async () => {
    const regions = ['/au/cases', '/ca/cases'];
    const { contexts } = await createTestSite(regions.map((path) => shop(path, alternates(regions))));
    for (const context of contexts.values()) expect((await duplicateOgRule.run(context)).status).toBe('pass');
    const slashes = await createTestSite([shop('/cases'), shop('//cases')]);
    for (const context of slashes.contexts.values()) expect((await duplicateOgRule.run(context)).status).toBe('pass');
  });

  it('still reports two pages that do not name each other', async () => {
    const { contexts } = await createTestSite([shop('/au/cases', alternates(['/au/cases'])), shop('/ca/cases')]);
    for (const context of contexts.values()) expect((await duplicateOgRule.run(context)).status).toBe('warn');
  });
});
