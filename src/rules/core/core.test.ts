import { describe, it, expect } from 'vitest';
import type { AuditContext } from '../../types.js';
import { canonicalHeaderRule } from './canonical-header.js';
import { nosnippetRule } from './nosnippet.js';
import { robotsMetaRule } from './robots-meta.js';
import { titleUniqueRule } from './title-unique.js';
import { createTestSite } from '../../testing/test-context.js';
import { canonicalOutsideHeadRule } from './canonical-outside-head.js';
import { canonicalAttributesRule } from './canonical-attributes.js';
import { canonicalMultipleRule } from './canonical-multiple.js';
import { canonicalExternalRule } from './canonical-external.js';
import { robotsDirectiveMismatchRule } from './robots-directive-mismatch.js';
import { previewDirectivesRule } from './preview-directives.js';
import { createTestContext } from '../../testing/test-context.js';
import { canonicalLoopRule } from './canonical-loop.js';
import { canonicalConflictingRule } from './canonical-conflicting.js';
import { titleLengthRule } from './title-length.js';
import { descriptionLengthRule } from './description-length.js';
import { getPresetConfig } from '../../config/writer.js';

/**
 * Create a mock AuditContext for testing
 */
function createContext(html: string, headers: Record<string, string> = {}, url = 'https://example.com'): AuditContext {
  return createTestContext(html, { url, headers });
}

describe('Core SEO Rules', () => {
  describe('canonicalHeaderRule', () => {
    it('should pass when neither HTML canonical nor Link header exists', async () => {
      const context = createContext('<html><head></head><body></body></html>');
      const result = await canonicalHeaderRule.run(context);
      expect(result.status).toBe('pass');
      expect(result.message).toContain('No conflicting canonical signals');
    });

    it('should pass when only HTML canonical exists', async () => {
      const html = '<html><head><link rel="canonical" href="https://example.com/page"></head></html>';
      const context = createContext(html);
      const result = await canonicalHeaderRule.run(context);
      expect(result.status).toBe('pass');
      expect(result.message).toContain('Single canonical signal');
      expect(result.details?.source).toBe('html');
    });

    it('should pass when only Link header exists', async () => {
      const html = '<html><head></head></html>';
      const headers = { link: '<https://example.com/page>; rel="canonical"' };
      const context = createContext(html, headers);
      const result = await canonicalHeaderRule.run(context);
      expect(result.status).toBe('pass');
      expect(result.message).toContain('Single canonical signal');
      expect(result.details?.source).toBe('header');
    });

    it('should pass when both exist and match', async () => {
      const html = '<html><head><link rel="canonical" href="https://example.com/page"></head></html>';
      const headers = { link: '<https://example.com/page>; rel="canonical"' };
      const context = createContext(html, headers);
      const result = await canonicalHeaderRule.run(context);
      expect(result.status).toBe('pass');
      expect(result.message).toContain('match');
    });

    it('should pass when both match with trailing slash difference', async () => {
      const html = '<html><head><link rel="canonical" href="https://example.com/page/"></head></html>';
      const headers = { link: '<https://example.com/page>; rel="canonical"' };
      const context = createContext(html, headers);
      const result = await canonicalHeaderRule.run(context);
      expect(result.status).toBe('pass');
    });

    it('should warn when both exist but differ', async () => {
      const html = '<html><head><link rel="canonical" href="https://example.com/page1"></head></html>';
      const headers = { link: '<https://example.com/page2>; rel="canonical"' };
      const context = createContext(html, headers);
      const result = await canonicalHeaderRule.run(context);
      expect(result.status).toBe('warn');
      expect(result.message).toContain('mismatch');
      expect(result.details?.htmlCanonical).toBe('https://example.com/page1');
      expect(result.details?.headerCanonical).toBe('https://example.com/page2');
    });
  });

  describe('an HTML/Link header canonical conflict is scored once', () => {
    const conflict = () =>
      createContext('<html><head><link rel="canonical" href="https://example.com/page1"></head></html>', {
        link: '<https://example.com/page2>; rel="canonical"',
      });

    it('core-canonical-conflicting fails it', async () => {
      expect((await canonicalConflictingRule.run(conflict())).status).toBe('fail');
      expect(canonicalConflictingRule.advisory).toBeFalsy();
    });

    it('a relative HTML canonical and an absolute header naming the same URL do not conflict', async () => {
      const same = createContext(
        '<html><head><link rel="canonical" href="/page1"></head></html>',
        { link: '<https://example.com/page1>; rel="canonical"' },
        'https://example.com/page1?ref=nav'
      );
      expect((await canonicalConflictingRule.run(same)).status).toBe('pass');
      expect((await canonicalHeaderRule.run(same)).status).toBe('pass');
    });

    it('a relative header target is resolved against the page too', async () => {
      const relative = (path: string) =>
        createContext('<html><head><link rel="canonical" href="https://example.com/page1"></head></html>', {
          link: `<${path}>; rel="canonical"`,
        }, 'https://example.com/page1');
      expect((await canonicalConflictingRule.run(relative('/page1'))).status).toBe('pass');
      expect((await canonicalConflictingRule.run(relative('/page2'))).status).toBe('fail');
    });

    it('resolves the HTML canonical against the base URL and the header against the URL that served the page', async () => {
      const cases = [
        // Requested as /old, served from /new/
        { url: 'https://example.com/old', finalUrl: 'https://example.com/new/', base: '', link: 'https://example.com/new/page' },
        // A <base href> moves the element's base, not the header's
        { url: 'https://example.com/a/b', baseUrl: 'https://example.com/en/', base: '<base href="/en/">', link: 'https://example.com/en/page' },
      ];
      for (const { base, link, ...urls } of cases) {
        const context = createTestContext(`<html><head>${base}<link rel="canonical" href="page"></head></html>`, {
          ...urls,
          headers: { link: `<${link}>; rel="canonical"` },
        });
        expect((await canonicalConflictingRule.run(context)).status, urls.url).toBe('pass');
        expect((await canonicalHeaderRule.run(context)).status, urls.url).toBe('pass');
      }

      // A relative header target resolves against the final URL, not <base href>
      const header = createTestContext('<html><head><base href="/en/"><link rel="canonical" href="https://example.com/x/page"></head></html>', {
        url: 'https://example.com/old',
        finalUrl: 'https://example.com/x/',
        baseUrl: 'https://example.com/en/',
        headers: { link: '<page>; rel="canonical"' },
      });
      expect((await canonicalConflictingRule.run(header)).status).toBe('pass');
    });

    it('core-canonical-header only notes it, as an advisory warning', async () => {
      expect(canonicalHeaderRule.advisory).toBe(true);
      const result = await canonicalHeaderRule.run(conflict());
      expect(result.status).toBe('warn');
      expect(result.message).toContain('scored under core-canonical-conflicting');
    });
  });

  describe('nosnippetRule', () => {
    it('should pass when no nosnippet directive exists', async () => {
      const html = '<html><head><meta name="robots" content="index, follow"></head></html>';
      const context = createContext(html);
      const result = await nosnippetRule.run(context);
      expect(result.status).toBe('pass');
      expect(result.message).toContain('allows search engine snippets');
    });

    it('should pass with no robots meta tag', async () => {
      const html = '<html><head></head></html>';
      const context = createContext(html);
      const result = await nosnippetRule.run(context);
      expect(result.status).toBe('pass');
    });

    it('should warn when nosnippet is in robots meta', async () => {
      const html = '<html><head><meta name="robots" content="nosnippet"></head></html>';
      const context = createContext(html);
      const result = await nosnippetRule.run(context);
      expect(result.status).toBe('warn');
      expect(result.message).toContain('blocks search snippets');
      expect(result.details?.issues).toContain('Meta robots contains "nosnippet"');
    });

    it('should warn when max-snippet:0 is present', async () => {
      const html = '<html><head><meta name="robots" content="max-snippet:0"></head></html>';
      const context = createContext(html);
      const result = await nosnippetRule.run(context);
      expect(result.status).toBe('warn');
      expect(result.message).toContain('blocks search snippets');
    });

    it('passes max-snippet:-1, which means no limit', async () => {
      for (const [name, content] of [['robots', 'max-snippet:-1'], ['googlebot', 'index, max-snippet:-1']]) {
        const html = `<html><head><meta name="${name}" content="${content}"></head></html>`;
        expect((await nosnippetRule.run(createContext(html))).status).toBe('pass');
      }
      const header = createContext('<html></html>', { 'x-robots-tag': 'max-snippet:-1' });
      expect((await nosnippetRule.run(header)).status).toBe('pass');
    });

    it('still warns on max-snippet:0 in the X-Robots-Tag header', async () => {
      const result = await nosnippetRule.run(createContext('<html></html>', { 'x-robots-tag': 'max-snippet:0' }));
      expect(result.status).toBe('warn');
    });

    it('should pass when max-snippet has positive value', async () => {
      const html = '<html><head><meta name="robots" content="max-snippet:160"></head></html>';
      const context = createContext(html);
      const result = await nosnippetRule.run(context);
      expect(result.status).toBe('pass');
    });

    it('should warn when nosnippet is in googlebot meta', async () => {
      const html = '<html><head><meta name="googlebot" content="nosnippet"></head></html>';
      const context = createContext(html);
      const result = await nosnippetRule.run(context);
      expect(result.status).toBe('warn');
      expect(result.details?.issues).toContain('Meta googlebot contains "nosnippet"');
    });

    it('should warn when nosnippet is in X-Robots-Tag header', async () => {
      const html = '<html><head></head></html>';
      const headers = { 'x-robots-tag': 'nosnippet' };
      const context = createContext(html, headers);
      const result = await nosnippetRule.run(context);
      expect(result.status).toBe('warn');
      expect(result.details?.issues).toContain('X-Robots-Tag header contains "nosnippet"');
    });
  });

  describe('robotsMetaRule', () => {
    it('should pass with no robots meta tag (default behavior)', async () => {
      const html = '<html><head></head></html>';
      const context = createContext(html);
      const result = await robotsMetaRule.run(context);
      expect(result.status).toBe('pass');
      expect(result.message).toContain('No robots meta tag found');
      expect(result.details?.defaultBehavior).toBe('index, follow');
    });

    it('should pass with index, follow', async () => {
      const html = '<html><head><meta name="robots" content="index, follow"></head></html>';
      const context = createContext(html);
      const result = await robotsMetaRule.run(context);
      expect(result.status).toBe('pass');
      expect(result.message).toContain('allow indexing');
    });

    it('should warn when noindex is present', async () => {
      const html = '<html><head><meta name="robots" content="noindex"></head></html>';
      const context = createContext(html);
      const result = await robotsMetaRule.run(context);
      expect(result.status).toBe('warn');
      expect(result.message).toContain('Restrictive indexing directives');
      expect(result.details?.issues).toContain('robots: "noindex"');
    });

    it('should warn when nofollow is present', async () => {
      const html = '<html><head><meta name="robots" content="nofollow"></head></html>';
      const context = createContext(html);
      const result = await robotsMetaRule.run(context);
      expect(result.status).toBe('warn');
      expect(result.details?.issues).toContain('robots: "nofollow"');
    });

    it('should pass noarchive, which only hides a cached copy, and still warn about what stands beside it', async () => {
      const html = '<html><head><meta name="robots" content="noarchive"></head></html>';
      const result = await robotsMetaRule.run(createContext(html));
      expect(result.status).toBe('pass');
      expect(result.details?.allDirectives).toEqual([{ source: 'meta[name="robots" i]', directives: ['noarchive'] }]);
      const both = await robotsMetaRule.run(createContext(html.replace('noarchive', 'noarchive,noindex')));
      expect(both.status).toBe('warn');
      expect(both.details?.issues).toEqual(['robots: "noindex"']);
    });

    it('should warn when none is present (equivalent to noindex, nofollow)', async () => {
      const html = '<html><head><meta name="robots" content="none"></head></html>';
      const context = createContext(html);
      const result = await robotsMetaRule.run(context);
      expect(result.status).toBe('warn');
      expect(result.details?.issues).toContain('robots: "none"');
    });

    it('should warn for googlebot specific noindex', async () => {
      const html = '<html><head><meta name="googlebot" content="noindex"></head></html>';
      const context = createContext(html);
      const result = await robotsMetaRule.run(context);
      expect(result.status).toBe('warn');
      expect(result.details?.issues).toContain('googlebot: "noindex"');
    });

    it('should warn for X-Robots-Tag header', async () => {
      const html = '<html><head></head></html>';
      const headers = { 'x-robots-tag': 'noindex' };
      const context = createContext(html, headers);
      const result = await robotsMetaRule.run(context);
      expect(result.status).toBe('warn');
      expect(result.details?.issues).toContain('X-Robots-Tag: "noindex"');
    });
  });

  describe('titleUniqueRule', () => {
    // core-title-unique compares pages, so it reads a whole crawl.
    const titled = (title: string, head = '') => `<html><head><title>${title}</title>${head}</head><body></body></html>`;
    const statusOf = async (pages: Array<{ url: string; html: string }>, url: string) => {
      const { contexts } = await createTestSite(pages);
      return titleUniqueRule.run(contexts.get(url)!);
    };

    it('leaves a page with no title to core-title-present', async () => {
      const result = await statusOf([{ url: 'https://example.com/', html: '<html><head></head></html>' }], 'https://example.com/');
      expect(result.status).toBe('not-measured');
      expect(result.reason).toBe('not-applicable');
    });

    it('should pass for a unique title', async () => {
      const result = await statusOf(
        [
          { url: 'https://example.com/page1', html: titled('Unique Page Title') },
          { url: 'https://example.com/page2', html: titled('Another Title') },
        ],
        'https://example.com/page1'
      );
      expect(result.status).toBe('pass');
      expect(result.message).toContain('unique');
    });

    it('flags every page in a duplicate group, the first one included', async () => {
      const pages = [
        { url: 'https://example.com/page1', html: titled('Same Title') },
        { url: 'https://example.com/page2', html: titled('Same Title') },
      ];
      const first = await statusOf(pages, 'https://example.com/page1');
      const second = await statusOf(pages, 'https://example.com/page2');
      expect(first.status).toBe('warn');
      expect(second.status).toBe('warn');
      expect(second.message).toContain('Duplicate title');
      expect(second.details?.duplicateUrls).toEqual(['https://example.com/page1']);
    });

    it('should detect duplicates with different case', async () => {
      const result = await statusOf(
        [
          { url: 'https://example.com/page1', html: titled('Same Title') },
          { url: 'https://example.com/page2', html: titled('SAME TITLE') },
        ],
        'https://example.com/page1'
      );
      expect(result.status).toBe('warn');
    });

    it('does not compare a later page of a paginated archive', async () => {
      const result = await statusOf(
        [
          { url: 'https://example.com/blog', html: titled('Blog') },
          { url: 'https://example.com/blog/page/2', html: titled('Blog') },
        ],
        'https://example.com/blog'
      );
      expect(result.status).toBe('pass');
    });

    it('does not compare a variant canonicalised to the base URL', async () => {
      const pages = [
        { url: 'https://example.com/shirt', html: titled('Shirt') },
        { url: 'https://example.com/shirt?color=red', html: titled('Shirt', '<link rel="canonical" href="https://example.com/shirt">') },
      ];
      expect((await statusOf(pages, 'https://example.com/shirt')).status).toBe('pass');
      const variant = await statusOf(pages, 'https://example.com/shirt?color=red');
      expect(variant.status).toBe('not-measured');
      expect(variant.reason).toBe('not-compared');
    });

    it('is not measured outside a crawl, and says it needs one', async () => {
      const result = await titleUniqueRule.run(createContext(titled('Alone')));
      expect(result.status).toBe('not-measured');
      // A missing crawl is "could not look", not "nothing to find": a fail_ci
      // gate on this rule must not pass a single-page run (ISSUE-002)
      expect(result.reason).toBe('needs-crawl');
    });
  });

  describe('canonicalOutsideHeadRule', () => {
    it('should pass when the canonical is inside the <head>', async () => {
      const html = '<html><head><link rel="canonical" href="https://example.com/"></head><body></body></html>';
      const context = createContext(html);
      const result = await canonicalOutsideHeadRule.run(context);
      expect(result.status).toBe('pass');
      expect(result.details?.outsideHead).toBe(0);
    });

    it('should pass when no canonical exists at all', async () => {
      const html = '<html><head></head><body></body></html>';
      const context = createContext(html);
      const result = await canonicalOutsideHeadRule.run(context);
      expect(result.status).toBe('pass');
    });

    it('should fail when the canonical is in the <body>', async () => {
      const html = '<html><head><title>t</title></head><body><link rel="canonical" href="https://example.com/"></body></html>';
      const context = createContext(html);
      const result = await canonicalOutsideHeadRule.run(context);
      expect(result.status).toBe('fail');
      expect(result.details?.outsideHead).toBe(1);
      expect(result.details?.hrefs).toContain('https://example.com/');
    });

    it('should fail when a canonical is in the <head> and another in the <body>', async () => {
      const html = '<html><head><link rel="canonical" href="https://example.com/"></head><body><link rel="canonical" href="https://example.com/dup"></body></html>';
      const context = createContext(html);
      const result = await canonicalOutsideHeadRule.run(context);
      expect(result.status).toBe('fail');
      expect(result.details?.outsideHead).toBe(1);
      expect(result.details?.hrefs).toEqual(['https://example.com/dup']);
    });
  });

  describe('canonicalAttributesRule', () => {
    it('should pass when the canonical carries only rel and href', async () => {
      const html = '<html><head><link rel="canonical" href="https://example.com/"></head></html>';
      const context = createContext(html);
      const result = await canonicalAttributesRule.run(context);
      expect(result.status).toBe('pass');
    });

    it('should pass when no canonical exists at all', async () => {
      const html = '<html><head></head><body></body></html>';
      const context = createContext(html);
      const result = await canonicalAttributesRule.run(context);
      expect(result.status).toBe('pass');
      expect(result.details?.found).toBe(false);
    });

    it('should fail when the canonical carries a type attribute', async () => {
      const html = '<html><head><link rel="canonical" href="https://example.com/" type="text/html"></head></html>';
      const context = createContext(html);
      const result = await canonicalAttributesRule.run(context);
      expect(result.status).toBe('fail');
      expect(result.details?.invalidAttributes).toContain('type');
    });

    it('should fail when the canonical carries an hreflang attribute', async () => {
      const html = '<html><head><link rel="canonical" href="https://example.com/" hreflang="en"></head></html>';
      const context = createContext(html);
      const result = await canonicalAttributesRule.run(context);
      expect(result.status).toBe('fail');
      expect(result.details?.invalidAttributes).toContain('hreflang');
    });

    it('should warn when the canonical carries a superfluous attribute', async () => {
      const html = '<html><head><link rel="canonical" href="https://example.com/" id="c" data-testid="true"></head></html>';
      const context = createContext(html);
      const result = await canonicalAttributesRule.run(context);
      expect(result.status).toBe('warn');
      expect(result.details?.superfluousAttributes).toEqual(['id']);
    });

    it('should pass data-* attributes, which a framework writes and nothing reads', async () => {
      const html = '<html><head><link rel="canonical" href="https://example.com/" data-next-head=""></head></html>';
      const result = await canonicalAttributesRule.run(createContext(html));
      expect(result.status).toBe('pass');
      expect(result.message).toContain('data-*');
    });

    it('should fail when invalid and superfluous attributes are combined', async () => {
      const html = '<html><head><link rel="canonical" href="https://example.com/" media="print" id="c"></head></html>';
      const context = createContext(html);
      const result = await canonicalAttributesRule.run(context);
      expect(result.status).toBe('fail');
      expect(result.details?.invalidAttributes).toContain('media');
      expect(result.details?.superfluousAttributes).toContain('id');
    });
  });

  describe('canonicalMultipleRule', () => {
    it('should pass when a single canonical exists', async () => {
      const html = '<html><head><link rel="canonical" href="https://example.com/"></head></html>';
      const context = createContext(html);
      const result = await canonicalMultipleRule.run(context);
      expect(result.status).toBe('pass');
      expect(result.details?.count).toBe(1);
    });

    it('should pass when no canonical exists at all', async () => {
      const html = '<html><head></head><body></body></html>';
      const context = createContext(html);
      const result = await canonicalMultipleRule.run(context);
      expect(result.status).toBe('pass');
      expect(result.details?.count).toBe(0);
    });

    it('should fail when multiple canonicals specify different URLs', async () => {
      const html = '<html><head><link rel="canonical" href="https://example.com/page-a"><link rel="canonical" href="https://example.com/page-b"></head></html>';
      const context = createContext(html);
      const result = await canonicalMultipleRule.run(context);
      expect(result.status).toBe('fail');
      expect(result.details?.count).toBe(2);
      expect(result.details?.match).toBe(false);
    });

    it('should warn when multiple canonicals specify the same URL', async () => {
      const html = '<html><head><link rel="canonical" href="https://example.com/"><link rel="canonical" href="https://example.com/"></head></html>';
      const context = createContext(html);
      const result = await canonicalMultipleRule.run(context);
      expect(result.status).toBe('warn');
      expect(result.details?.count).toBe(2);
      expect(result.details?.match).toBe(true);
    });

    it('should warn for duplicates that differ only by trailing slash', async () => {
      const html = '<html><head><link rel="canonical" href="https://example.com/page/"><link rel="canonical" href="https://example.com/page"></head></html>';
      const context = createContext(html);
      const result = await canonicalMultipleRule.run(context);
      expect(result.status).toBe('warn');
      expect(result.details?.match).toBe(true);
    });
  });

  describe('robotsDirectiveMismatchRule', () => {
    it('should pass when neither meta robots nor X-Robots-Tag exists', async () => {
      const html = '<html><head></head><body></body></html>';
      const context = createContext(html);
      const result = await robotsDirectiveMismatchRule.run(context);
      expect(result.status).toBe('pass');
      expect(result.message).toContain('No robots directives declared');
    });

    it('should pass when only the HTML declares noindex', async () => {
      const html = '<html><head><meta name="robots" content="noindex"></head></html>';
      const context = createContext(html);
      const result = await robotsDirectiveMismatchRule.run(context);
      expect(result.status).toBe('pass');
    });

    it('should pass when only the header declares noindex', async () => {
      const html = '<html><head></head></html>';
      const headers = { 'x-robots-tag': 'noindex' };
      const context = createContext(html, headers);
      const result = await robotsDirectiveMismatchRule.run(context);
      expect(result.status).toBe('pass');
    });

    it('should fail when HTML declares noindex but the header declares index', async () => {
      const html = '<html><head><meta name="robots" content="noindex,nofollow"></head></html>';
      const headers = { 'x-robots-tag': 'index,nofollow' };
      const context = createContext(html, headers);
      const result = await robotsDirectiveMismatchRule.run(context);
      expect(result.status).toBe('fail');
      expect(result.details?.mismatches).toContain('noindex');
    });

    it('should fail when HTML declares index but the header declares noindex', async () => {
      const html = '<html><head><meta name="robots" content="index,follow"></head></html>';
      const headers = { 'x-robots-tag': 'noindex' };
      const context = createContext(html, headers);
      const result = await robotsDirectiveMismatchRule.run(context);
      expect(result.status).toBe('fail');
      expect(result.details?.mismatches).toContain('noindex');
    });

    it('should fail when HTML declares follow but the header declares nofollow', async () => {
      const html = '<html><head><meta name="robots" content="index,follow"></head></html>';
      const headers = { 'x-robots-tag': 'index,nofollow' };
      const context = createContext(html, headers);
      const result = await robotsDirectiveMismatchRule.run(context);
      expect(result.status).toBe('fail');
      expect(result.details?.mismatches).toContain('nofollow');
    });

    it('should warn when noindex is declared in both HTML and the header', async () => {
      const html = '<html><head><meta name="robots" content="noindex"></head></html>';
      const headers = { 'x-robots-tag': 'noindex' };
      const context = createContext(html, headers);
      const result = await robotsDirectiveMismatchRule.run(context);
      expect(result.status).toBe('warn');
      expect(result.message).toContain('noindex declared in 2 locations');
    });

    it('should warn when nofollow is declared in both HTML and the header', async () => {
      const html = '<html><head><meta name="robots" content="nofollow"></head></html>';
      const headers = { 'x-robots-tag': 'nofollow' };
      const context = createContext(html, headers);
      const result = await robotsDirectiveMismatchRule.run(context);
      expect(result.status).toBe('warn');
      expect(result.message).toContain('nofollow declared in 2 locations');
    });

    it('should warn when multiple meta robots tags declare noindex', async () => {
      const html = '<html><head><meta name="robots" content="noindex,nofollow"><meta name="robots" content="noindex,follow"></head></html>';
      const context = createContext(html);
      const result = await robotsDirectiveMismatchRule.run(context);
      expect(result.status).toBe('warn');
      expect(result.message).toContain('noindex declared in 2 locations');
    });

    it('should ignore bot-prefixed header segments when comparing', async () => {
      const html = '<html><head><meta name="robots" content="index,follow"></head></html>';
      const headers = { 'x-robots-tag': 'googlebot: noindex' };
      const context = createContext(html, headers);
      const result = await robotsDirectiveMismatchRule.run(context);
      expect(result.status).toBe('pass');
    });
  });

  describe('canonicalExternalRule', () => {
    it('should surface a canonical pointing to a different host', async () => {
      const html = '<html><head><link rel="canonical" href="https://cdn.example.net/syndicated-post"></head></html>';
      const context = createContext(html, {}, 'https://example.com/blog/post');
      const result = await canonicalExternalRule.run(context);
      expect(result.status).toBe('pass');
      expect(result.details?.external).toBe(true);
      expect(result.details?.canonicalHost).toBe('cdn.example.net');
      expect(result.details?.pageHost).toBe('example.com');
      expect(result.message).toContain('cdn.example.net');
    });

    it('should pass quietly when the canonical is on the same host', async () => {
      const html = '<html><head><link rel="canonical" href="https://example.com/blog/post"></head></html>';
      const context = createContext(html, {}, 'https://example.com/blog/post?utm=1');
      const result = await canonicalExternalRule.run(context);
      expect(result.status).toBe('pass');
      expect(result.details?.external).toBe(false);
    });

    it('should not be measured when no canonical tag is declared', async () => {
      const context = createContext('<html><head></head></html>');
      const result = await canonicalExternalRule.run(context);
      expect(result.status).toBe('not-measured');
      expect(result.details?.found).toBe(false);
    });

    it('should not be measured when the canonical URL cannot be parsed', async () => {
      const html = '<html><head><link rel="canonical" href="http://[bad"></head></html>';
      const context = createContext(html);
      const result = await canonicalExternalRule.run(context);
      expect(result.status).toBe('not-measured');
      expect(result.details?.found).toBe(true);
    });

    it('should resolve a relative canonical against the page URL', async () => {
      const html = '<html><head><link rel="canonical" href="/blog/post"></head></html>';
      const context = createContext(html, {}, 'https://example.com/blog/post');
      const result = await canonicalExternalRule.run(context);
      expect(result.status).toBe('pass');
      expect(result.details?.external).toBe(false);
      expect(result.details?.canonicalUrl).toBe('https://example.com/blog/post');
    });
  });
  describe('canonicalLoopRule (canonicalized page note)', () => {
    it('is advisory, so it never moves the score', () => {
      expect(canonicalLoopRule.advisory).toBe(true);
    });

    it('notes a page canonicalized to another URL as a warning, never a failure', async () => {
      const html = '<html><head><link rel="canonical" href="https://example.com/other"></head></html>';
      const result = await canonicalLoopRule.run(createContext(html, {}, 'https://example.com/page'));
      expect(result.status).toBe('warn');
      expect(result.message).toContain('canonicalized to another URL');
      expect(result.message).not.toMatch(/loop/i);
    });

    it('passes a self-referencing canonical', async () => {
      const html = '<html><head><link rel="canonical" href="https://example.com/page/"></head></html>';
      expect((await canonicalLoopRule.run(createContext(html, {}, 'https://example.com/page'))).status).toBe('pass');
    });

    it('passes a page with no canonical', async () => {
      expect((await canonicalLoopRule.run(createContext('<html><head></head></html>'))).status).toBe('pass');
    });
  });
});

describe('core-preview-directives (advisory)', () => {
  const page = (head: string, headers: Record<string, string> = {}, body = '') =>
    createContext(`<html><head>${head}</head><body>${body}</body></html>`, headers);

  it('passes and lists every preview directive Google reads, from meta, header and markup', async () => {
    const result = await previewDirectivesRule.run(
      page(
        '<meta name="robots" content="max-image-preview:large, max-video-preview:-1, notranslate">',
        { 'x-robots-tag': 'googlebot: indexifembedded' },
        '<p><span data-nosnippet>price</span><div data-nosnippet>x</div></p>'
      )
    );
    expect(result.status).toBe('pass');
    expect(result.details?.directives).toEqual([
      { directive: 'max-image-preview:large', source: 'meta' },
      { directive: 'max-video-preview:-1', source: 'meta' },
      { directive: 'notranslate', source: 'meta' },
      { directive: 'indexifembedded', source: 'header' },
    ]);
    expect(result.details?.dataNosnippet).toEqual({ count: 2, elements: ['span', 'div'] });
    expect(result.message).toContain('data-nosnippet on 2 elements');
  });

  it('warns only on max-image-preview:none, read with or without a space', async () => {
    for (const content of ['max-image-preview:none', 'index, max-image-preview: none']) {
      const result = await previewDirectivesRule.run(page(`<meta name="googlebot" content="${content}">`));
      expect(result.status).toBe('warn');
      expect(result.message).toContain('max-image-preview:none');
    }
    const standard = await previewDirectivesRule.run(page('<meta name="robots" content="max-image-preview:standard">'));
    expect(standard.status).toBe('pass');
  });

  it('says nothing of image previews on a page that has no result, unless another page may show its content', async () => {
    const result = await previewDirectivesRule.run(page('<meta name="googlebot" content="noindex, nofollow, max-image-preview:none">'));
    expect(result).toMatchObject({ status: 'not-measured', reason: 'not-applicable', details: { directives: [{ directive: 'max-image-preview:none', source: 'meta' }] } });
    const embedded = await previewDirectivesRule.run(page('<meta name="googlebot" content="noindex, indexifembedded, max-image-preview:none">'));
    expect(embedded.status).toBe('warn');
  });

  it("ignores another crawler's directives in the header", async () => {
    const bingOnly = await previewDirectivesRule.run(page('', { 'x-robots-tag': 'bingbot: max-image-preview:none' }));
    expect(bingOnly.status).toBe('not-measured');
    const mixed = await previewDirectivesRule.run(
      page('<meta name="robots" content="notranslate">', { 'x-robots-tag': 'bingbot: max-image-preview:none' })
    );
    expect(mixed.status).toBe('pass');
    expect(mixed.details?.directives).toEqual([{ directive: 'notranslate', source: 'meta' }]);
  });

  it('passes a page whose directives set no preview limit', async () => {
    const result = await previewDirectivesRule.run(page('<meta name="robots" content="index, follow">'));
    expect(result.status).toBe('pass');
    expect(result.message).toMatch(/^No preview limits/);
  });

  it('is not measured on a page with no robots directives', async () => {
    const result = await previewDirectivesRule.run(page('<title>x</title>'));
    expect(result.status).toBe('not-measured');
    expect(result.reason).toBe('not-applicable');
    expect(previewDirectivesRule.advisory).toBe(true);
  });
});

describe('core-title-length (advisory, words not characters)', () => {
  const page = (title: string | null) =>
    createTestContext(`<html><head>${title === null ? '' : `<title>${title}</title>`}</head><body></body></html>`);

  it('is advisory: the title length moves no score', () => {
    expect(titleLengthRule.advisory).toBe(true);
  });

  it('leaves a missing or empty title to core-title-present', async () => {
    for (const title of [null, '', '   ']) {
      const result = await titleLengthRule.run(page(title));
      expect(result.status).toBe('not-measured');
      expect(result.reason).toBe('not-applicable');
    }
  });

  it('warns on a title of one or two words', async () => {
    for (const title of ['Home', 'About Us']) {
      const result = await titleLengthRule.run(page(title));
      expect(result.status).toBe('warn');
      expect(result.details?.words).toBe(title.split(' ').length);
    }
  });

  it('passes a short title of three words, which a 30-character floor warned on', async () => {
    const result = await titleLengthRule.run(page('Acme Widget Pricing'));
    expect(result.status).toBe('pass');
    expect(result.details?.length).toBeLessThan(30);
  });

  it('passes a long title: truncation is content-title-pixel-width\'s finding', async () => {
    const title = 'Industrial Widgets for Assembly Lines, Tested to Tolerance and Shipped On Time — Acme Supply';
    expect(title.length).toBeGreaterThan(60);
    const result = await titleLengthRule.run(page(title));
    expect(result.status).toBe('pass');
  });

  it('counts words in scripts written without spaces', async () => {
    const result = await titleLengthRule.run(page('東京の天気予報'));
    expect(result.status).toBe('pass');
    expect(result.details?.words).toBeGreaterThan(2);
  });

  it('does not count a Japanese particle as a word', async () => {
    // Tokyo's weather: 東京, 天気 and 予報, without の
    expect((await titleLengthRule.run(page('東京の天気予報'))).details?.words).toBe(3);
    // "Company overview", written with a particle: two words
    const result = await titleLengthRule.run(page('会社の概要'));
    expect(result.details?.words).toBe(2);
    expect(result.status).toBe('warn');
  });

  it('counts the words on either side of a colon', async () => {
    const result = await titleLengthRule.run(page('Wikipedia:Contents — Wikipedia'));
    expect(result.details?.words).toBe(3);
    expect(result.status).toBe('pass');
  });
});

describe('core-description-length (advisory, no default floor)', () => {
  const page = (description: string | null) =>
    createTestContext(
      `<html><head>${description === null ? '' : `<meta name="description" content="${description}">`}</head><body></body></html>`
    );
  // Google's own "good" snippet examples include descriptions of 80 and 108 characters
  const short = 'Learn about the Mechanical Pencil: how it works, its history and where to buy one.';

  it('is advisory: the description length moves no score', () => {
    expect(descriptionLengthRule.advisory).toBe(true);
  });

  it('leaves a missing or empty description to core-description-present', async () => {
    for (const description of [null, '', '  ']) {
      const result = await descriptionLengthRule.run(page(description));
      expect(result.status).toBe('not-measured');
      expect(result.reason).toBe('not-applicable');
    }
  });

  it('passes a short description by default: there is no 120-character floor', async () => {
    expect(short.length).toBeLessThan(120);
    const result = await descriptionLengthRule.run(page(short));
    expect(result.status).toBe('pass');
  });

  it('warns past 160 characters', async () => {
    const result = await descriptionLengthRule.run(page('x'.repeat(161)));
    expect(result.status).toBe('warn');
    expect(result.message).toContain('over 160');
  });

  it('keeps a configured minimum and maximum working', async () => {
    const options = { min_length: 120, max_length: 160 };
    const under = await descriptionLengthRule.run(page(short), options);
    expect(under.status).toBe('warn');
    expect(under.message).toContain('configured minimum of 120');
    const inside = await descriptionLengthRule.run(page('y'.repeat(130)), options);
    expect(inside.status).toBe('pass');
  });

  it('is no longer pinned to 120-160 by the blog preset', () => {
    expect(getPresetConfig('blog').rule_options).toBeUndefined();
  });
});
