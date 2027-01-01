import { describe, it, expect, afterEach, vi } from 'vitest';
import type { AuditContext } from '../../types.js';
import { ogImageSizeRule } from './og-image-size.js';
import { ogUrlCanonicalRule } from './og-url-canonical.js';
import { shareButtonsRule } from './share-buttons.js';
import { socialProfilesRule } from './social-profiles.js';
import { createTestContext } from '../../testing/test-context.js';
import { png } from './image-fixtures.js';
import { ogTitleRule } from './og-title.js';
import { ogImageRule } from './og-image.js';
import { ogDescriptionRule } from './og-description.js';
import { ogUrlRule } from './og-url.js';
import { twitterCardRule } from './twitter-card.js';
import { socialMetaMultipleRule } from './meta-multiple.js';
import { tagsInBodyRule } from './tags-in-body.js';
import { shareImages } from './share-image.js';
import { canonicalPresentRule } from '../core/canonical-present.js';
import { robotsMetaRule } from '../core/robots-meta.js';
import { hreflangRule } from '../i18n/hreflang.js';
import { metaInBodyRule } from '../content/meta-in-body.js';

/**
 * Helper to create an audit context from HTML
 */
function createContext(html: string, url = 'https://example.com'): AuditContext {
  return createTestContext(html, { url });
}

describe('Social Rules', () => {
  describe('social-og-image-size', () => {
    const IMAGE = 'https://example.com/image.png';
    const head = (dims = '') => `<html><head><meta property="og:image" content="${IMAGE}">${dims}</head></html>`;
    const declared = (w: string, h: string) => `<meta property="og:image:width" content="${w}"><meta property="og:image:height" content="${h}">`;
    const serveImage = (bytes: Uint8Array<ArrayBuffer>, status = 200) =>
      vi.stubGlobal('fetch', vi.fn(async () => new Response(bytes, { status, headers: { 'content-type': 'image/png' } })));
    afterEach(() => vi.unstubAllGlobals());

    it('is not measured without an og:image, or without declared dimensions', async () => {
      expect((await ogImageSizeRule.run(createContext('<html><head></head></html>'))).status).toBe('not-measured');
      expect((await ogImageSizeRule.run(createContext(head()))).status).toBe('not-measured');
    });

    it('passes when the declared size is the real size', async () => {
      serveImage(png(1200, 630));
      const result = await ogImageSizeRule.run(createContext(head(declared('1200', '630'))));
      expect(result.status).toBe('pass');
      expect(result.details?.actual).toEqual({ width: 1200, height: 630 });
    });

    it('warns when the declared size is not the real size', async () => {
      serveImage(png(600, 315));
      const result = await ogImageSizeRule.run(createContext(head(declared('1200', '630'))));
      expect(result.status).toBe('warn');
      expect(result.message).toContain('declares 1200×630 but the image is 600×315');
    });

    it('warns when the declared values are not whole pixel counts', async () => {
      const result = await ogImageSizeRule.run(createContext(head(declared('wide', '630'))));
      expect(result.status).toBe('warn');
    });

    it('is not measured when the image cannot be read', async () => {
      serveImage(new Uint8Array(0), 404);
      const result = await ogImageSizeRule.run(createContext(head(declared('1200', '630'))));
      expect(result.status).toBe('not-measured');
    });
  });

  describe('social-og-url-canonical', () => {
    it('should pass when og:url matches canonical', async () => {
      const context = createContext(`
        <html><head>
          <meta property="og:url" content="https://example.com/page">
          <link rel="canonical" href="https://example.com/page">
        </head></html>
      `);
      const result = await ogUrlCanonicalRule.run(context);
      expect(result.status).toBe('pass');
      expect(result.details?.match).toBe(true);
    });

    it('should pass when URLs match with trailing slash normalization', async () => {
      const context = createContext(`
        <html><head>
          <meta property="og:url" content="https://example.com/page/">
          <link rel="canonical" href="https://example.com/page">
        </head></html>
      `);
      const result = await ogUrlCanonicalRule.run(context);
      expect(result.status).toBe('pass');
    });

    it('FIXED resolves a relative og:url as it does the canonical', async () => {
      const relative = (ogUrl: string) => ogUrlCanonicalRule.run(createContext(`<html><head><meta property="og:url" content="${ogUrl}"><link rel="canonical" href="/archive"></head></html>`));
      expect((await relative('/archive')).status).toBe('pass');
      const other = await relative('/other');
      expect(other.status).toBe('fail');
      expect(other.message).toContain('og:url (/other)');
    });

    it('should fail when og:url differs from canonical', async () => {
      const context = createContext(`
        <html><head>
          <meta property="og:url" content="https://example.com/wrong-page">
          <link rel="canonical" href="https://example.com/page">
        </head></html>
      `);
      const result = await ogUrlCanonicalRule.run(context);
      expect(result.status).toBe('fail');
      expect(result.details?.match).toBe(false);
    });

    it('is not applicable when og:url is missing: social-og-url reports that', async () => {
      const context = createContext(`
        <html><head>
          <link rel="canonical" href="https://example.com/page">
        </head></html>
      `);
      const result = await ogUrlCanonicalRule.run(context);
      expect(result.status).toBe('not-measured');
      expect(result.reason).toBe('not-applicable');
      expect(result.details?.hasOgUrl).toBe(false);
    });

    it('is not applicable when the canonical is missing: core-canonical-present reports that', async () => {
      const context = createContext('<html><head><meta property="og:url" content="https://example.com/page"></head></html>');
      const result = await ogUrlCanonicalRule.run(context);
      expect(result.status).toBe('not-measured');
      expect(result.reason).toBe('not-applicable');
    });

    it('resolves a relative canonical against the page before comparing', async () => {
      const context = createContext(
        `<html><head>
          <meta property="og:url" content="https://example.com/blog/post">
          <link rel="canonical" href="/blog/post">
        </head></html>`,
        'https://example.com/blog/post?utm_source=x'
      );
      const result = await ogUrlCanonicalRule.run(context);
      expect(result.status).toBe('pass');
    });

    it('reads og:url from <head> only, as social-og-url does', async () => {
      const context = createContext(
        `<html><head><title>T</title><link rel="canonical" href="https://example.com/p"></head>` +
          `<body><meta property="og:url" content="https://example.com/p"><p>x</p></body></html>`,
        'https://example.com/p'
      );
      const result = await ogUrlCanonicalRule.run(context);
      // A tag in <body> is missing, and a missing og:url is social-og-url's finding
      expect(result.status).toBe('not-measured');
      expect(result.details?.hasOgUrl).toBe(false);
    });

    it('is not applicable when neither og:url nor a canonical exists', async () => {
      const context = createContext('<html><head></head></html>');
      const result = await ogUrlCanonicalRule.run(context);
      expect(result.status).toBe('not-measured');
      expect(result.reason).toBe('not-applicable');
    });
  });

  describe('social-share-buttons', () => {
    it('should pass when multiple share platforms detected', async () => {
      const context = createContext(`
        <html><body>
          <a href="https://www.facebook.com/sharer/sharer.php?u=test">Share on Facebook</a>
          <a href="https://twitter.com/intent/tweet?url=test">Share on Twitter</a>
          <a href="https://www.linkedin.com/shareArticle?url=test">Share on LinkedIn</a>
        </body></html>
      `);
      const result = await shareButtonsRule.run(context);
      expect(result.status).toBe('pass');
      expect(result.details?.platformCount).toBeGreaterThanOrEqual(2);
    });

    it('should pass when share widget is detected', async () => {
      const context = createContext(`
        <html><body>
          <div class="addthis_toolbox">Share buttons here</div>
        </body></html>
      `);
      const result = await shareButtonsRule.run(context);
      expect(result.status).toBe('pass');
      expect(result.details?.hasShareContainer).toBe(true);
    });

    it('should warn when only one platform detected', async () => {
      const context = createContext(`
        <html><head><script type="application/ld+json">{"@type":"BlogPosting","headline":"A post"}</script></head><body>
          <a href="https://www.facebook.com/sharer/sharer.php?u=test">Share on Facebook</a>
        </body></html>
      `, 'https://example.com/blog/a-post');
      const result = await shareButtonsRule.run(context);
      expect(result.status).toBe('warn');
      expect(result.details?.limitedPlatforms).toBe(true);
    });

    it('should warn when no share buttons found', async () => {
      const article = '<script type="application/ld+json">{"@type":"Article","headline":"A"}</script>';
      const context = createContext(`<html><head>${article}</head><body><p>No share buttons here</p></body></html>`, 'https://example.com/post');
      const result = await shareButtonsRule.run(context);
      expect(result.status).toBe('warn');
      expect(result.details?.hasShareButtons).toBe(false);
    });

    it('should detect WhatsApp share links', async () => {
      const context = createContext(`
        <html><body>
          <a href="https://wa.me/?text=Check+this+out">WhatsApp</a>
          <a href="https://www.facebook.com/sharer/sharer.php?u=test">Facebook</a>
        </body></html>
      `);
      const result = await shareButtonsRule.run(context);
      expect(result.status).toBe('pass');
      expect(result.details?.platforms).toContain('WhatsApp');
    });
  });

  describe('social-profiles', () => {
    it('should pass when 3+ social profiles found', async () => {
      const context = createContext(`
        <html><body>
          <footer>
            <a href="https://facebook.com/company">Facebook</a>
            <a href="https://twitter.com/company">Twitter</a>
            <a href="https://instagram.com/company">Instagram</a>
            <a href="https://linkedin.com/company/mycompany">LinkedIn</a>
          </footer>
        </body></html>
      `);
      const result = await socialProfilesRule.run(context);
      expect(result.status).toBe('pass');
      expect(result.details?.profileCount).toBeGreaterThanOrEqual(3);
    });

    it('should detect sameAs in structured data', async () => {
      const context = createContext(`
        <html><head>
          <script type="application/ld+json">
            {
              "@context": "https://schema.org",
              "@type": "Organization",
              "name": "Example",
              "sameAs": [
                "https://facebook.com/example",
                "https://twitter.com/example",
                "https://instagram.com/example"
              ]
            }
          </script>
        </head></html>
      `);
      const result = await socialProfilesRule.run(context);
      expect(result.status).toBe('pass');
      expect(result.details?.profileCount).toBeGreaterThanOrEqual(3);
    });

    it('should warn when only 1-2 profiles found', async () => {
      const context = createContext(`
        <html><body>
          <footer>
            <a href="https://facebook.com/company">Facebook</a>
          </footer>
        </body></html>
      `);
      const result = await socialProfilesRule.run(context);
      expect(result.status).toBe('warn');
      expect(result.details?.profileCount).toBe(1);
    });

    it('should warn when no profiles found', async () => {
      const context = createContext('<html><body><p>No social links</p></body></html>');
      const result = await socialProfilesRule.run(context);
      expect(result.status).toBe('warn');
      expect(result.details?.hasProfiles).toBe(false);
    });

    it('should not count share links as profiles', async () => {
      const context = createContext(`
        <html><body>
          <a href="https://facebook.com/sharer/sharer.php?u=test">Share</a>
          <a href="https://twitter.com/intent/tweet?url=test">Tweet</a>
        </body></html>
      `);
      const result = await socialProfilesRule.run(context);
      expect(result.status).toBe('warn');
      expect(result.details?.hasProfiles).toBe(false);
    });

    it('should detect GitHub profiles', async () => {
      const context = createContext(`
        <html><body>
          <footer class="social">
            <a href="https://github.com/company">GitHub</a>
            <a href="https://twitter.com/company">Twitter</a>
            <a href="https://linkedin.com/company/mycompany">LinkedIn</a>
          </footer>
        </body></html>
      `);
      const result = await socialProfilesRule.run(context);
      expect(result.status).toBe('pass');
      const platforms = (result.details?.profiles as { platform: string }[]).map((p) => p.platform);
      expect(platforms).toContain('GitHub');
    });
  });
});

describe('share tags count only when written in <head>', () => {
  const TAGS =
    '<meta property="og:title" content="Title"><meta property="og:image" content="https://example.com/i.png"><meta name="twitter:card" content="summary">';
  const inHead = () => createContext(`<html><head><title>T</title>${TAGS}</head><body><p>x</p></body></html>`);
  const inBody = () => createContext(`<html><head><title>T</title></head><body><p>x</p>${TAGS}</body></html>`);
  // The <div> closes the head early; the tags after it are still written in the head source
  const afterBreak = () => createContext(`<html><head><title>T</title><div>promo</div>${TAGS}</head><body><p>x</p></body></html>`);

  it.each([
    ['social-og-title', ogTitleRule],
    ['social-twitter-card', twitterCardRule],
  ])('%s passes tags in <head> and fails tags written only in <body>', async (_id, rule) => {
    expect((await rule.run(inHead())).status).toBe('pass');
    const body = await rule.run(inBody());
    expect(body.status).toBe('fail');
    expect(body.message).toContain('one is written in <body>');
  });

  it('social-og-image passes a tag in <head>, and leaves a block written only in <body> to social-og-title', async () => {
    expect((await ogImageRule.run(inHead())).status).toBe('pass');
    const body = await ogImageRule.run(inBody());
    expect(body).toMatchObject({ status: 'not-measured', reason: 'not-applicable' });
  });

  it.each([
    ['social-og-title', ogTitleRule],
    ['social-twitter-card', twitterCardRule],
  ])('%s still counts a tag written after a head break, with a note', async (_id, rule) => {
    const result = await rule.run(afterBreak());
    expect(result.status).toBe('pass');
    expect(result.details?.afterHeadBreak).toContain('<div>');
  });

  it('counts tags written between </head> and <body>, which the parser puts in <head>', async () => {
    const context = createContext(
      `<!doctype html><html><head><title>T</title></head>\n${TAGS}\n<body><p>x</p></body></html>`
    );
    for (const rule of [ogTitleRule, ogImageRule, twitterCardRule]) {
      const result = await rule.run(context);
      expect(result.status, rule.id).toBe('pass');
      expect(result.details?.afterHeadBreak, rule.id).toBeUndefined();
    }
    expect((await tagsInBodyRule.run(context)).status).toBe('pass');
    expect((await socialMetaMultipleRule.run(context)).status).toBe('pass');
  });

  it('the share image is read from <head> only', () => {
    expect(shareImages(inHead())).toHaveLength(1);
    expect(shareImages(inBody())).toHaveLength(0);
  });

  it('social-meta-multiple does not count a second value written in <body>', async () => {
    const html = '<html><head><meta property="og:title" content="A"></head><body><meta property="og:title" content="B"></body></html>';
    expect((await socialMetaMultipleRule.run(createContext(html))).status).toBe('pass');
  });

  describe('social-tags-in-body', () => {
    it('is advisory', () => {
      expect(tagsInBodyRule.advisory).toBe(true);
    });

    it('is not measured on a page with no share tags', async () => {
      const result = await tagsInBodyRule.run(createContext('<html><head><title>T</title></head><body></body></html>'));
      expect(result.status).toBe('not-measured');
      expect(result.reason).toBe('not-applicable');
    });

    it('passes when every share tag is in <head>, including after a head break', async () => {
      expect((await tagsInBodyRule.run(inHead())).status).toBe('pass');
      expect((await tagsInBodyRule.run(afterBreak())).status).toBe('pass');
    });

    it('warns, never fails, on share tags written in <body>, naming each', async () => {
      const result = await tagsInBodyRule.run(inBody());
      expect(result.status).toBe('warn');
      expect(result.details?.inBody).toBe(3);
      expect(result.message).toContain('og:title, og:image, twitter:card');
    });

    it('does not count tags inside a <noscript> in the body', async () => {
      const html = '<html><head><meta property="og:title" content="T"></head><body><noscript><meta property="og:image" content="x"></noscript></body></html>';
      expect((await tagsInBodyRule.run(createContext(html))).status).toBe('pass');
    });
  });
});

describe('indexing rules note a tag written after a head break, without changing their verdict', () => {
  const page = (late: string) => createContext(`<html><head><title>T</title><span>x</span>${late}</head><body></body></html>`, 'https://example.com/');

  it('core-canonical-present', async () => {
    const result = await canonicalPresentRule.run(page('<link rel="canonical" href="https://example.com/">'));
    expect(result.status).toBe('pass');
    expect(result.details?.afterHeadBreak).toContain('canonical tag');
    const clean = await canonicalPresentRule.run(createContext('<html><head><link rel="canonical" href="https://example.com/"></head></html>'));
    expect(clean.details?.afterHeadBreak).toBeUndefined();
  });

  it('core-robots-meta', async () => {
    const result = await robotsMetaRule.run(page('<meta name="robots" content="noindex">'));
    expect(result.status).toBe('warn');
    expect(result.details?.afterHeadBreak).toContain('robots meta tag');
  });

  it('i18n-hreflang', async () => {
    const result = await hreflangRule.run(page('<link rel="alternate" hreflang="en" href="https://example.com/"><link rel="alternate" hreflang="x-default" href="https://example.com/">'));
    expect(result.details?.afterHeadBreak).toContain('hreflang tag');
  });
});

describe('a share tag written in <body> is scored once', () => {
  it('fails social-og-title, is named by social-tags-in-body, and content-meta-in-body leaves it', async () => {
    const context = createContext(
      '<html><head><title>T</title></head><body><meta property="og:title" content="Only here"></body></html>'
    );
    expect((await ogTitleRule.run(context)).status).toBe('fail');
    expect((await tagsInBodyRule.run(context)).status).toBe('warn');
    expect((await metaInBodyRule.run(context)).status).toBe('pass');
  });

  it('content-meta-in-body still fails a description meta written in <body>', async () => {
    const context = createContext(
      '<html><head><title>T</title></head><body><meta property="og:title" content="X"><meta name="description" content="Lost"></body></html>'
    );
    const result = await metaInBodyRule.run(context);
    expect(result.status).toBe('fail');
    expect((result.details?.issues as Array<{ tag: string }>).map((issue) => issue.tag)).toEqual(['<meta name="description">']);
  });
});

describe('a page with no Open Graph tags gets one finding', () => {
  const none = () => createContext('<html><head><title>T</title><link rel="canonical" href="https://example.com/"></head><body></body></html>');
  const partial = () =>
    createContext('<html><head><title>T</title><meta property="og:title" content="T"></head><body></body></html>');

  it('social-og-title fails and says the block is missing', async () => {
    const result = await ogTitleRule.run(none());
    expect(result.status).toBe('fail');
    expect(result.message).toContain('No Open Graph tags');
  });

  it.each([
    ['social-og-description', ogDescriptionRule],
    ['social-og-image', ogImageRule],
    ['social-og-url', ogUrlRule],
    ['social-og-url-canonical', ogUrlCanonicalRule],
  ])('%s is not applicable', async (_id, rule) => {
    expect(await rule.run(none())).toMatchObject({ status: 'not-measured', reason: 'not-applicable' });
  });

  it('on a page with a block, a missing og:description warns (optional on ogp.me) and og:image still fails', async () => {
    expect((await ogDescriptionRule.run(partial())).status).toBe('warn');
    expect((await ogImageRule.run(partial())).status).toBe('fail');
    expect((await ogUrlRule.run(partial())).status).toBe('fail');
  });

  it('counts a block declared with name= as a block', async () => {
    const named = createContext('<html><head><meta name="og:title" content="T"></head><body></body></html>');
    expect((await ogImageRule.run(named)).status).toBe('fail');
  });
});
