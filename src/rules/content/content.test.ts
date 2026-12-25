import { describe, it, expect, beforeEach } from 'vitest';
import { load } from 'cheerio';
import type { AuditContext } from '../../types.js';
import { wordCountRule } from './word-count.js';
import { readingLevelRule } from './reading-level.js';
import { keywordStuffingRule } from './keyword-stuffing.js';
import { articleLinksRule } from './article-links.js';
import { authorInfoRule } from './author-info.js';
import { freshnessRule } from './freshness.js';
import { brokenHtmlRule } from './broken-html.js';
import { metaInBodyRule } from './meta-in-body.js';
import { mimeTypeRule } from './mime-type.js';
import {
  duplicateDescriptionRule,
} from './duplicate-description.js';
import { titleSameAsDescriptionRule } from './title-same-as-description.js';
import { duplicateH1Rule } from './duplicate-h1.js';
import { createTestContext, createTestSite } from '../test-context.js';
import type { SiteContext } from '../../types.js';

/**
 * Create a mock AuditContext for testing
 */
function createContext(
  html: string,
  headers: Record<string, string> = {},
  url = 'https://example.com'
): AuditContext {
  const $ = load(html);

  // Extract links from HTML
  const links: AuditContext['links'] = [];
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href') || '';
    const text = $(el).text().trim();
    const isInternal = href.startsWith('/') || href.includes('example.com');
    const isNoFollow = $(el).attr('rel')?.includes('nofollow') || false;
    links.push({ href, text, isInternal, isNoFollow });
  });

  return createTestContext(html, {
    url,
    $,
    headers,
    statusCode: 200,
    responseTime: 100,
    cwv: {},
    links,
    images: [],
  });
}

/**
 * Generate text with specified word count using varied vocabulary
 */
function generateText(wordCount: number): string {
  // Large vocabulary to avoid keyword stuffing detection
  const words = [
    'the', 'quick', 'brown', 'fox', 'jumps', 'over', 'lazy', 'dog',
    'technology', 'business', 'science', 'education', 'health', 'sports',
    'music', 'art', 'travel', 'food', 'fashion', 'politics', 'economy',
    'environment', 'culture', 'history', 'literature', 'philosophy',
    'mathematics', 'physics', 'chemistry', 'biology', 'astronomy',
    'geography', 'psychology', 'sociology', 'anthropology', 'linguistics',
    'architecture', 'engineering', 'medicine', 'law', 'finance',
    'marketing', 'management', 'design', 'photography', 'film',
    'theater', 'dance', 'painting', 'sculpture', 'poetry', 'novel',
    'essay', 'journalism', 'broadcasting', 'publishing', 'advertising',
    'research', 'development', 'innovation', 'creativity', 'imagination',
    'inspiration', 'motivation', 'dedication', 'perseverance', 'success',
    'achievement', 'excellence', 'quality', 'performance', 'efficiency',
    'productivity', 'sustainability', 'responsibility', 'integrity', 'trust',
    'respect', 'collaboration', 'communication', 'leadership', 'teamwork',
    'strategy', 'planning', 'execution', 'evaluation', 'improvement',
    'growth', 'expansion', 'diversification', 'specialization', 'focus',
    'clarity', 'precision', 'accuracy', 'reliability', 'consistency',
  ];
  const result: string[] = [];
  for (let i = 0; i < wordCount; i++) {
    result.push(words[i % words.length]);
  }
  return result.join(' ');
}

describe('Content Rules', () => {
  describe('wordCountRule', () => {
    it('should pass for content with 300+ words', async () => {
      const html = `<html><body><article>${generateText(350)}</article></body></html>`;
      const context = createContext(html);
      const result = await wordCountRule.run(context);
      expect(result.status).toBe('pass');
      expect(result.message).toContain('Adequate content length');
    });

    it('should warn for thin content (< 300 words)', async () => {
      const html = `<html><body><article>${generateText(200)}</article></body></html>`;
      const context = createContext(html);
      const result = await wordCountRule.run(context);
      expect(result.status).toBe('warn');
      expect(result.message).toContain('Thin content');
    });

    it('should fail for extremely thin content (< 100 words)', async () => {
      const html = `<html><body><article>${generateText(50)}</article></body></html>`;
      const context = createContext(html);
      const result = await wordCountRule.run(context);
      expect(result.status).toBe('fail');
      expect(result.message).toContain('Extremely thin');
    });

    it('should exclude nav/footer from word count', async () => {
      const html = `<html><body>
        <nav>${generateText(200)}</nav>
        <article>${generateText(50)}</article>
        <footer>${generateText(200)}</footer>
      </body></html>`;
      const context = createContext(html);
      const result = await wordCountRule.run(context);
      // Should only count the 50 words in article
      expect(result.status).toBe('fail');
    });
  });

  describe('readingLevelRule', () => {
    it('should pass for readable content (score 60-70)', async () => {
      // Simple, readable content
      const html = `<html><body><article>
        The cat sat on the mat. The dog ran in the park.
        Birds fly in the sky. Fish swim in the sea.
        Children play in the garden. Parents watch them carefully.
        The sun shines bright today. Clouds float in the blue sky.
        Life is simple and good. We enjoy each moment.
      </article></body></html>`;
      const context = createContext(html);
      const result = await readingLevelRule.run(context);
      // Actual score may vary, but should be in acceptable range
      expect(['pass', 'warn']).toContain(result.status);
    });

    it('should skip check for very short content', async () => {
      const html = '<html><body><article>Short text.</article></body></html>';
      const context = createContext(html);
      const result = await readingLevelRule.run(context);
      expect(result.status).toBe('pass');
      expect(result.details?.skipped).toBe(true);
    });

    it('should provide reading level description', async () => {
      const html = `<html><body><article>${'The small team ships one good page every day. '.repeat(15)}</article></body></html>`;
      const context = createContext(html);
      const result = await readingLevelRule.run(context);
      expect(result.details?.levelDescription).toBeDefined();
    });
  });

  describe('keywordStuffingRule', () => {
    it('should pass when no word exceeds 2% density', async () => {
      const html = `<html><body><article>${generateText(200)}</article></body></html>`;
      const context = createContext(html);
      const result = await keywordStuffingRule.run(context);
      expect(result.status).toBe('pass');
    });

    it('should warn when keyword density is high', async () => {
      // Repeat "keyword" many times, on a page long enough to be analysed
      const stuffedContent = 'keyword '.repeat(60) + generateText(400);
      const html = `<html><body><article>${stuffedContent}</article></body></html>`;
      const context = createContext(html);
      const result = await keywordStuffingRule.run(context);
      expect(result.status).toBe('warn');
    });

    it('should skip check for very short content', async () => {
      const html = '<html><body><article>Short text here.</article></body></html>';
      const context = createContext(html);
      const result = await keywordStuffingRule.run(context);
      expect(result.status).toBe('pass');
      expect(result.details?.skipped).toBe(true);
    });

    it('should ignore stopwords in calculation', async () => {
      // "the" and other stopwords appear many times but should be ignored
      const stopwords = 'the and is are was were be been being have has had do does did will would could should may might must can shall ';
      const content = stopwords.repeat(10) + generateText(400);
      const html = `<html><body><article>${content}</article></body></html>`;
      const context = createContext(html);
      const result = await keywordStuffingRule.run(context);
      // Should pass because stopwords are filtered out
      expect(result.status).toBe('pass');
      expect(result.details?.skipped).toBeUndefined();
    });

    // Regression tests: each of these fixtures reproduces a false positive
    // reported from a live crawl where the rule fired on 66% of the sample.
    describe('false positive regressions', () => {
      // `details` is loosely typed on RuleResult, so narrow it here.
      const flaggedWords = (details: unknown): string[] => {
        const d = (details ?? {}) as Record<string, Array<{ word: string }>>;
        return [...(d.overusedWords ?? []), ...(d.severelyOverusedWords ?? [])].map(
          (w) => w.word
        );
      };

      it('should not flag a topical term on a page about that topic', async () => {
        // bluebillywig.com: a video platform flagged for saying "video"
        const content = 'video '.repeat(30) + generateText(500);
        const html = `<html><body><article>${content}</article></body></html>`;
        const result = await keywordStuffingRule.run(createContext(html));
        expect(result.status).toBe('pass');
        expect(result.details?.topicTerm).toBe('video');
      });

      it('should not treat domain fragments as keywords', async () => {
        // dailyadvent.com: flagged for "com" at 7.6% density
        const content =
          'Read it at dailyadvent.com or news.dailyadvent.com today. '.repeat(20) +
          generateText(400);
        const html = `<html><body><article>${content}</article></body></html>`;
        const result = await keywordStuffingRule.run(createContext(html));
        expect(flaggedWords(result.details)).not.toContain('com');
      });

      it('should not treat icon font ligatures as keywords', async () => {
        // expediapartnercentral.com: flagged for "icon"
        const icons = '<i class="material-icons">icon</i> '.repeat(20);
        const html = `<html><body><article>${icons}${generateText(400)}</article></body></html>`;
        const result = await keywordStuffingRule.run(createContext(html));
        expect(flaggedWords(result.details)).not.toContain('icon');
      });

      it('should not analyse short pages where density is meaningless', async () => {
        // goodgamestudios.com: "choose" used 3x on a 124-word homepage
        const content = `Welcome to our studio. Choose your adventure and start
          playing today. We have been making games for fifteen years. Choose a
          title from our catalogue of strategy worlds. Choose to join us if you
          want to help shape what comes next. ${generateText(60)}`;
        const html = `<html><body><article>${content}</article></body></html>`;
        const result = await keywordStuffingRule.run(createContext(html));
        expect(result.status).toBe('pass');
        expect(result.details?.skipped).toBe(true);
      });

      it('should still catch genuine stuffing above the topic allowance', async () => {
        const content = 'cheap seo services '.repeat(45) + generateText(300);
        const html = `<html><body><article>${content}</article></body></html>`;
        const result = await keywordStuffingRule.run(createContext(html));
        expect(result.status).toBe('warn');
      });

      it('should never return fail', async () => {
        const content = 'spam '.repeat(400) + generateText(200);
        const html = `<html><body><article>${content}</article></body></html>`;
        const result = await keywordStuffingRule.run(createContext(html));
        expect(result.status).not.toBe('fail');
      });
    });
  });

  describe('articleLinksRule', () => {
    it('should pass for appropriate link density', async () => {
      const links = '<a href="/page1">Link 1</a> <a href="/page2">Link 2</a> <a href="https://external.com">External</a>';
      const html = `<html><body><article>${generateText(200)} ${links}</article></body></html>`;
      const context = createContext(html);
      const result = await articleLinksRule.run(context);
      expect(result.status).toBe('pass');
    });

    it('should warn for too few links', async () => {
      const html = `<html><body><article>${generateText(500)}</article></body></html>`;
      const context = createContext(html, {}, 'https://example.com/blog/post');
      const result = await articleLinksRule.run(context);
      expect(result.status).toBe('warn');
      expect(result.message).toContain('too low');
    });

    it('should skip for short content', async () => {
      const html = `<html><body><article>${generateText(50)}</article></body></html>`;
      const context = createContext(html, {}, 'https://example.com/blog/post');
      const result = await articleLinksRule.run(context);
      expect(result.status).toBe('pass');
      expect(result.details?.skipped).toBe(true);
    });
  });

  describe('authorInfoRule', () => {
    it('should pass when schema.org author present', async () => {
      const html = `<html><head>
        <script type="application/ld+json">{"@type": "Article", "author": {"@type": "Person", "name": "John Doe"}}</script>
      </head><body></body></html>`;
      const context = createContext(html);
      const result = await authorInfoRule.run(context);
      expect(result.status).toBe('pass');
      expect(result.details?.signals).toContain('Schema.org author: "John Doe"');
    });

    it('should pass when rel=author link present', async () => {
      const html = '<html><body><a rel="author" href="/authors/john">John Doe</a></body></html>';
      const context = createContext(html);
      const result = await authorInfoRule.run(context);
      expect(result.status).toBe('pass');
    });

    it('should pass when meta author present', async () => {
      const html = '<html><head><meta name="author" content="John Doe"></head><body></body></html>';
      const context = createContext(html);
      const result = await authorInfoRule.run(context);
      expect(result.status).toBe('pass');
    });

    it('should warn when no author info found', async () => {
      const html = '<html><head></head><body><p>Content without author</p></body></html>';
      const context = createContext(html);
      const result = await authorInfoRule.run(context);
      expect(result.status).toBe('warn');
    });
  });

  describe('freshnessRule', () => {
    it('should pass when datePublished in JSON-LD', async () => {
      const html = `<html><head>
        <script type="application/ld+json">{"@type": "Article", "datePublished": "2024-01-15"}</script>
      </head><body></body></html>`;
      const context = createContext(html);
      const result = await freshnessRule.run(context);
      expect(result.status).toBe('pass');
    });

    it('should pass when time element with datetime', async () => {
      const html = '<html><body><time datetime="2024-01-15">January 15, 2024</time></body></html>';
      const context = createContext(html);
      const result = await freshnessRule.run(context);
      expect(result.status).toBe('pass');
    });

    it('should pass when article:published_time meta', async () => {
      const html = '<html><head><meta property="article:published_time" content="2024-01-15T10:00:00Z"></head><body></body></html>';
      const context = createContext(html);
      const result = await freshnessRule.run(context);
      expect(result.status).toBe('pass');
    });

    it('should pass when Last-Modified header present', async () => {
      const html = '<html><body></body></html>';
      const headers = { 'last-modified': 'Tue, 15 Jan 2024 10:00:00 GMT' };
      const context = createContext(html, headers);
      const result = await freshnessRule.run(context);
      expect(result.status).toBe('pass');
    });

    it('should warn when no date signals', async () => {
      const html = '<html><body><p>Content without dates</p></body></html>';
      const context = createContext(html);
      const result = await freshnessRule.run(context);
      expect(result.status).toBe('warn');
    });
  });

  describe('brokenHtmlRule', () => {
    it('should pass for valid HTML structure', async () => {
      const html = '<html><head><title>Test</title></head><body><h1>Title</h1><p>Content</p></body></html>';
      const context = createContext(html);
      const result = await brokenHtmlRule.run(context);
      expect(result.status).toBe('pass');
    });

    it('leaves duplicate ids, empty headings and nameless buttons to the a11y rules', async () => {
      const html = '<html><body><div id="dup">One</div><div id="dup">Two</div><h1></h1><button></button></body></html>';
      const result = await brokenHtmlRule.run(createContext(html));
      expect(result.status).toBe('pass');
    });

    it('allows a block inside a link, which HTML5 permits, and an image a script fills', async () => {
      const html = '<html><body><a href="/x"><div>Card</div></a><img data-src="/a.jpg"><picture><img srcset="/b.jpg 1x"></picture></body></html>';
      const result = await brokenHtmlRule.run(createContext(html));
      expect(result.status).toBe('pass');
    });

    it('should warn for a block inside a span', async () => {
      const result = await brokenHtmlRule.run(createContext('<html><body><span><div>Text</div></span></body></html>'));
      expect(result.status).toBe('warn');
      expect((result.details?.categories as Record<string, number>)['invalid-nesting']).toBe(1);
    });

    it('should fail for many issues', async () => {
      const html = `<html><body>
        <span><div>1</div></span><strong><p>2</p></strong>
        <center>3</center><font>4</font>
        <img>
      </body></html>`;
      const context = createContext(html);
      const result = await brokenHtmlRule.run(context);
      expect(result.status).toBe('fail');
    });
  });

  describe('metaInBodyRule', () => {
    it('should pass when all meta in head', async () => {
      const html = '<html><head><meta name="description" content="Test"><title>Test</title></head><body></body></html>';
      const context = createContext(html);
      const result = await metaInBodyRule.run(context);
      expect(result.status).toBe('pass');
    });

    it('should fail when meta tag in body', async () => {
      const html = '<html><head></head><body><meta name="description" content="Wrong place"></body></html>';
      const context = createContext(html);
      const result = await metaInBodyRule.run(context);
      expect(result.status).toBe('fail');
    });

    it('leaves a title in body to htmlval-title-outside-head', async () => {
      const html = '<html><head></head><body><title>Wrong place</title></body></html>';
      const context = createContext(html);
      const result = await metaInBodyRule.run(context);
      expect(result.status).toBe('pass');
    });

    it('leaves a canonical in body to core-canonical-outside-head, which scores it', async () => {
      const html = '<html><head></head><body><link rel="canonical" href="https://example.com"></body></html>';
      const context = createContext(html);
      const result = await metaInBodyRule.run(context);
      expect(result.status).toBe('pass');
    });
  });

  describe('mimeTypeRule', () => {
    it('should pass for text/html with utf-8', async () => {
      const html = '<html><body></body></html>';
      const headers = { 'content-type': 'text/html; charset=utf-8' };
      const context = createContext(html, headers);
      const result = await mimeTypeRule.run(context);
      expect(result.status).toBe('pass');
    });

    it('should leave a missing charset to htmlval-missing-charset', async () => {
      const html = '<html><body></body></html>';
      const headers = { 'content-type': 'text/html' };
      const context = createContext(html, headers);
      const result = await mimeTypeRule.run(context);
      expect(result.status).toBe('not-measured');
    });

    it('should warn for non-utf-8 charset', async () => {
      const html = '<html><body></body></html>';
      const headers = { 'content-type': 'text/html; charset=iso-8859-1' };
      const context = createContext(html, headers);
      const result = await mimeTypeRule.run(context);
      expect(result.status).toBe('warn');
    });

    it('should fail for wrong mime type', async () => {
      const html = '<html><body></body></html>';
      const headers = { 'content-type': 'application/json' };
      const context = createContext(html, headers);
      const result = await mimeTypeRule.run(context);
      expect(result.status).toBe('fail');
    });

    it('should fail for missing Content-Type header', async () => {
      const html = '<html><body></body></html>';
      const context = createContext(html, {});
      const result = await mimeTypeRule.run(context);
      expect(result.status).toBe('fail');
    });
  });

  describe('duplicateDescriptionRule', () => {
    // content-duplicate-description compares pages, so it reads a whole crawl.
    const described = (description: string) =>
      `<html><head><title>T</title><meta name="description" content="${description}"></head><body></body></html>`;
    const run = async (pages: Array<{ url: string; html: string }>, url: string) => {
      const { contexts } = await createTestSite(pages);
      return duplicateDescriptionRule.run(contexts.get(url)!);
    };

    it('leaves a missing description to core-description-present', async () => {
      const result = await run([{ url: 'https://example.com/', html: '<html><head></head><body></body></html>' }], 'https://example.com/');
      expect(result.status).toBe('not-measured');
      expect(result.reason).toBe('not-applicable');
    });

    it('should pass for unique description', async () => {
      const result = await run(
        [
          { url: 'https://example.com/page1', html: described('This is a unique page description that is long enough to be valid.') },
          { url: 'https://example.com/page2', html: described('A different description that is also long enough to be valid here.') },
        ],
        'https://example.com/page1'
      );
      expect(result.status).toBe('pass');
      expect(result.message).toContain('unique');
    });

    it('flags every page sharing a description, the first one included', async () => {
      const desc = 'This is a duplicate description that appears on multiple pages for testing purposes.';
      const pages = [
        { url: 'https://example.com/page1', html: described(desc) },
        { url: 'https://example.com/page2', html: described(desc) },
      ];
      const first = await run(pages, 'https://example.com/page1');
      const second = await run(pages, 'https://example.com/page2');
      expect(first.status).toBe('warn');
      expect(second.status).toBe('warn');
      expect(second.message).toContain('Duplicate');
      expect(second.details?.duplicateUrls).toEqual(['https://example.com/page1']);
    });

    it('should detect duplicates with different case', async () => {
      const result = await run(
        [
          { url: 'https://example.com/page1', html: described('Same Description Here for testing, long enough to count.') },
          { url: 'https://example.com/page2', html: described('SAME DESCRIPTION HERE FOR TESTING, LONG ENOUGH TO COUNT.') },
        ],
        'https://example.com/page2'
      );
      expect(result.status).toBe('warn');
    });

    it('judges uniqueness, not length: a short unique description passes', async () => {
      const result = await run(
        [
          { url: 'https://example.com/page1', html: described('Short.') },
          { url: 'https://example.com/page2', html: described('Another short one.') },
        ],
        'https://example.com/page1'
      );
      expect(result.status).toBe('pass');
      expect(result.details).not.toHaveProperty('isOptimalLength');
      const missing = await run([{ url: 'https://example.com/', html: '<html><head></head><body></body></html>' }], 'https://example.com/');
      expect(JSON.stringify(missing.details)).not.toMatch(/120|160/);
    });
  });

  describe('titleSameAsDescriptionRule', () => {
    it('should warn when title and meta description are identical', async () => {
      const html = `<html><head>
        <title>Blue Running Shoes for Marathon Training</title>
        <meta name="description" content="Blue Running Shoes for Marathon Training">
      </head><body></body></html>`;
      const result = await titleSameAsDescriptionRule.run(createContext(html));
      expect(result.status).toBe('warn');
      expect(result.message).toContain('identical');
    });

    it('should warn when identical except for case and whitespace', async () => {
      const html = `<html><head>
        <title>Blue Running Shoes</title>
        <meta name="description" content="  blue   running shoes ">
      </head><body></body></html>`;
      const result = await titleSameAsDescriptionRule.run(createContext(html));
      expect(result.status).toBe('warn');
    });

    it('should pass when title and meta description differ', async () => {
      const html = `<html><head>
        <title>Blue Running Shoes</title>
        <meta name="description" content="Shop lightweight blue running shoes built for marathon training.">
      </head><body></body></html>`;
      const result = await titleSameAsDescriptionRule.run(createContext(html));
      expect(result.status).toBe('pass');
      expect(result.message).toContain('different');
    });

    it('should pass when the title is missing (handled by other rules)', async () => {
      const html = `<html><head>
        <meta name="description" content="A description without a title.">
      </head><body></body></html>`;
      const result = await titleSameAsDescriptionRule.run(createContext(html));
      expect(result.status).toBe('pass');
      expect(result.details?.reason).toBe('skipped');
    });

    it('should pass when the meta description is missing (handled by other rules)', async () => {
      const html = `<html><head>
        <title>A Title Without Description</title>
      </head><body></body></html>`;
      const result = await titleSameAsDescriptionRule.run(createContext(html));
      expect(result.status).toBe('pass');
      expect(result.details?.reason).toBe('skipped');
    });
  });

  describe('duplicateH1Rule', () => {
    /** Minimal SiteContext carrying only the per-page crawl inventory. */
    function makeSiteWithH1s(
      pages: Record<string, { statusCode: number; h1?: string }>
    ): SiteContext {
      return {
        entryUrl: 'https://example.com/',
        pageCount: Object.keys(pages).length,
        depthByUrl: new Map(),
        inboundLinksByUrl: new Map(),
        outboundLinksByUrl: new Map(),
        normalize: (u: string) => u,
        pages: new Map(
          Object.entries(pages).map(([u, info]) => [
            u,
            {
              noindex: false,
              nofollow: false,
              disallowed: false,
              hreflangOut: {},
              ...info,
            },
          ])
        ),
      };
    }

    const H1_HTML = '<html><body><h1>Ignored - the crawl inventory supplies the h1</h1></body></html>';

    it('should report unmeasured without a crawl (no site inventory)', async () => {
      const result = await duplicateH1Rule.run(
        createContext(H1_HTML, {}, 'https://example.com/a')
      );
      expect(result.weight).toBe(0);
    });

    it('should report unmeasured when the page is missing from the crawl inventory', async () => {
      const site = makeSiteWithH1s({
        'https://example.com/b': { statusCode: 200, h1: 'Shoes' },
      });
      const context = createTestContext(H1_HTML, {
        url: 'https://example.com/a',
        site,
      });
      const result = await duplicateH1Rule.run(context);
      expect(result.weight).toBe(0);
    });

    it('should report unmeasured when the page has no h1 recorded', async () => {
      const site = makeSiteWithH1s({
        'https://example.com/a': { statusCode: 200 },
        'https://example.com/b': { statusCode: 200, h1: 'Shoes' },
      });
      const context = createTestContext(H1_HTML, {
        url: 'https://example.com/a',
        site,
      });
      const result = await duplicateH1Rule.run(context);
      expect(result.weight).toBe(0);
    });

    it('should warn when another crawled page has the exact same h1', async () => {
      const site = makeSiteWithH1s({
        'https://example.com/a': { statusCode: 200, h1: 'Blue Running Shoes' },
        'https://example.com/b': { statusCode: 200, h1: 'Blue Running Shoes' },
        'https://example.com/c': { statusCode: 200, h1: 'Trail Shoes' },
      });
      const context = createTestContext(H1_HTML, {
        url: 'https://example.com/a',
        site,
      });
      const result = await duplicateH1Rule.run(context);
      expect(result.status).toBe('warn');
      expect(result.details?.duplicateCount).toBe(1);
      expect(result.details?.duplicateUrls).toEqual(['https://example.com/b']);
    });

    it('should pass when no other crawled page shares the h1', async () => {
      const site = makeSiteWithH1s({
        'https://example.com/a': { statusCode: 200, h1: 'Blue Running Shoes' },
        'https://example.com/b': { statusCode: 200, h1: 'Trail Shoes' },
      });
      const context = createTestContext(H1_HTML, {
        url: 'https://example.com/a',
        site,
      });
      const result = await duplicateH1Rule.run(context);
      expect(result.status).toBe('pass');
    });

    it('should not count near-identical h1s with different case as duplicates', async () => {
      const site = makeSiteWithH1s({
        'https://example.com/a': { statusCode: 200, h1: 'Blue Running Shoes' },
        'https://example.com/b': { statusCode: 200, h1: 'blue running shoes' },
      });
      const context = createTestContext(H1_HTML, {
        url: 'https://example.com/a',
        site,
      });
      const result = await duplicateH1Rule.run(context);
      expect(result.status).toBe('pass');
    });
  });
});
