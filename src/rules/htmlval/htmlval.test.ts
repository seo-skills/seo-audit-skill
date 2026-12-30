import { describe, it, expect } from 'vitest';
import { titleOutsideHeadRule } from './title-outside-head.js';
import { baseUrlRule } from './base-url.js';
import { getFixSuggestion } from '../../reporters/fix-suggestions.js';
import { sizeLimitRule } from './size-limit.js';
import { invalidHeadRule } from './invalid-head.js';
import { scanHead } from './head-source.js';
import { metaInBodyRule } from '../content/meta-in-body.js';
import { createTestContext } from '../../testing/test-context.js';

/**
 * Create a mock AuditContext for testing
 */
function createContext(html: string, url = 'https://example.com') {
  return createTestContext(html, { url });
}

describe('HTML Validation Rules', () => {
  describe('titleOutsideHeadRule', () => {
    it('should pass when the title is inside <head>', async () => {
      const html = '<html><head><title>My Page</title></head><body></body></html>';
      const result = await titleOutsideHeadRule.run(createContext(html));
      expect(result.status).toBe('pass');
      expect(result.message).toContain('inside <head>');
    });

    it('should pass when no <title> element exists', async () => {
      const html = '<html><head></head><body></body></html>';
      const result = await titleOutsideHeadRule.run(createContext(html));
      expect(result.status).toBe('pass');
      expect(result.message).toContain('No <title> element found');
    });

    it('should fail when the title is inside <body>', async () => {
      const html =
        '<!doctype html><html><head><meta charset="utf-8"></head>' +
        '<body><title>Oh what a page title</title><p>content</p></body></html>';
      const result = await titleOutsideHeadRule.run(createContext(html));
      expect(result.status).toBe('fail');
      expect(result.score).toBe(0);
      expect(result.message).toContain('outside of <head>');
      expect(result.details?.count).toBe(1);
      expect(result.details?.titles).toEqual(['Oh what a page title']);
    });

    it('should fail when a second title sits in <body> alongside one in <head>', async () => {
      const html =
        '<html><head><title>Good</title></head>' +
        '<body><title>Bad</title></body></html>';
      const result = await titleOutsideHeadRule.run(createContext(html));
      expect(result.status).toBe('fail');
      expect(result.details?.titles).toEqual(['Bad']);
    });
  });

  describe('baseUrlRule', () => {
    it('should pass when no <base> element exists', async () => {
      const html = '<html><head><title>Page</title></head><body></body></html>';
      const result = await baseUrlRule.run(createContext(html));
      expect(result.status).toBe('pass');
      expect(result.message).toContain('No <base> element found');
    });

    it('should pass with a single valid base href', async () => {
      const html = '<html><head><base href="https://example.com/"></head><body></body></html>';
      const result = await baseUrlRule.run(createContext(html));
      expect(result.status).toBe('pass');
      expect(result.message).toContain('single valid <base> element');
    });

    it('should fail when the base href is empty', async () => {
      const html = '<html><head><base href=""></head><body></body></html>';
      const result = await baseUrlRule.run(createContext(html));
      expect(result.status).toBe('fail');
      expect(result.score).toBe(0);
      expect(result.message).toContain('empty or malformed');
    });

    it('should fail when the base href attribute is missing', async () => {
      const html = '<html><head><base></head><body></body></html>';
      const result = await baseUrlRule.run(createContext(html));
      expect(result.status).toBe('fail');
    });

    it('should fail when the base href uses an invalid protocol', async () => {
      const html = '<html><head><base href="htttps://example.com"></head><body></body></html>';
      const result = await baseUrlRule.run(createContext(html));
      expect(result.status).toBe('fail');
      expect(result.details?.problems).toEqual([
        { href: 'htttps://example.com', reason: 'invalid-protocol' },
      ]);
    });

    it('should fail when the base href contains whitespace', async () => {
      const html = '<html><head><base href="https://exam ple.com"></head><body></body></html>';
      const result = await baseUrlRule.run(createContext(html));
      expect(result.status).toBe('fail');
      expect(result.details?.problems).toEqual([
        { href: 'https://exam ple.com', reason: 'malformed' },
      ]);
    });

    it('should fail with multiple <base> elements using different hrefs', async () => {
      const html =
        '<html><head><base href="https://example.com"><base href="https://other.com">' +
        '</head><body></body></html>';
      const result = await baseUrlRule.run(createContext(html));
      expect(result.status).toBe('fail');
      expect(result.message).toContain('different hrefs');
      expect(result.details?.count).toBe(2);
    });

    it('should warn with multiple <base> elements using the same href', async () => {
      const html =
        '<html><head><base href="https://example.com"><base href="https://example.com">' +
        '</head><body></body></html>';
      const result = await baseUrlRule.run(createContext(html));
      expect(result.status).toBe('warn');
      expect(result.score).toBe(50);
      expect(result.message).toContain('Only one <base> element is allowed');
    });
  });

  describe('sizeLimitRule', () => {
    it('advises the size it measures against', () => {
      expect(getFixSuggestion('htmlval-size-limit')).toMatch(/below 2MB, where Googlebot stops reading/);
    });

    it('should pass for a small document', async () => {
      const html = '<html><head><title>Page</title></head><body>Hello</body></html>';
      const result = await sizeLimitRule.run(createContext(html));
      expect(result.status).toBe('pass');
      expect(result.score).toBe(100);
    });

    it('should pass a page of 600 KB: perf-page-weight judges transfer size', async () => {
      const html = `<html><body>${'a'.repeat(600 * 1024)}</body></html>`;
      const result = await sizeLimitRule.run(createContext(html));
      expect(result.status).toBe('pass');
    });

    it('should warn from 1.5 MB, close to the Googlebot cutoff', async () => {
      const html = `<html><body>${'a'.repeat(1.6 * 1024 * 1024)}</body></html>`;
      const result = await sizeLimitRule.run(createContext(html));
      expect(result.status).toBe('warn');
      expect(result.message).toContain('close to the 2 MB');
    });

    it('should fail above ~2 MB with the Googlebot crawl-cutoff message', async () => {
      const html = `<html><body>${'a'.repeat(2 * 1024 * 1024 + 1024)}</body></html>`;
      const result = await sizeLimitRule.run(createContext(html));
      expect(result.status).toBe('fail');
      expect(result.score).toBe(0);
      expect(result.message).toContain('Googlebot');
      expect(result.message).toContain('2 MB');
      expect(result.details?.threshold).toBe('~2 MB');
    });
  });
});

describe('htmlval-invalid-head: the eight allowed elements', () => {
  const page = (head: string, body = '<p>Body</p>') => createTestContext(`<!doctype html><html><head>${head}</head><body>${body}</body></html>`);

  it('passes a head with only allowed elements, comments, and a noscript tracking pixel', async () => {
    const head = `<meta charset="utf-8"><title>T</title><base href="/"><link rel="canonical" href="https://example.com/">
      <script>var a = "<div>";</script><style>p{}</style><template><div>x</div></template>
      <!-- <div>commented</div> --><noscript><img src="https://example.com/pixel.gif" alt=""></noscript>
      <meta name="robots" content="index">`;
    const result = await invalidHeadRule.run(page(head));
    expect(result.status).toBe('pass');
  });

  it.each(['<h1>Heading</h1>', '<iframe src="/x"></iframe>', '<svg></svg>', '<br>', '<my-widget></my-widget>'])(
    'warns on %s, which the old list of body elements missed',
    async (element) => {
      const result = await invalidHeadRule.run(page(`<title>T</title>${element}`));
      expect(result.status).toBe('warn');
    }
  );

  it('does not break on <noframes>, <basefont> or <bgsound>, which the parser keeps in <head>', async () => {
    const context = page(
      '<title>T</title><noframes><div>Frames</div> text</noframes><basefont size="3"><bgsound src="a.mid"><meta name="description" content="d">'
    );
    expect(context.$('head meta[name="description"]')).toHaveLength(1);
    expect((await invalidHeadRule.run(context)).status).toBe('pass');
  });

  it('treats stray text as a break', async () => {
    const result = await invalidHeadRule.run(page('<title>T</title> } <meta name="description" content="d">'));
    expect(result.status).toBe('warn');
    expect(result.details?.closedBy).toBe('text "}"');
    expect(result.details?.invalidElements).toEqual([]);
  });

  // HTML whitespace is tab, line feed, form feed, carriage return and space
  // only; any other character, even one JavaScript calls whitespace, is text
  // that closes the head (WHATWG HTML, "in head" insertion mode)
  it.each([
    ['a no-break space', ' ', 'character U+00A0'],
    ['a byte order mark', '﻿', 'character U+FEFF'],
    ['a vertical tab', '\u000B', 'character U+000B'],
    ['an em space', ' ', 'character U+2003'],
    ['a no-break space before words', ' Hi', 'text " Hi"'],
  ])('treats %s as text that closes the head', async (_label, text, closedBy) => {
    const context = page(`<title>T</title>${text}<meta name="description" content="d">`);
    const result = await invalidHeadRule.run(context);
    expect(result.status).toBe('warn');
    expect(result.details?.closedBy).toBe(closedBy);
    // The parser moved the description into <body>; the break is this rule's finding alone
    expect(context.$('body meta[name="description"]')).toHaveLength(1);
    expect((await metaInBodyRule.run(context)).status).toBe('pass');
  });

  it('fails when a canonical or hreflang tag comes after the break', async () => {
    const head =
      '<title>T</title><div>promo</div><link rel="canonical" href="https://example.com/"><meta name="robots" content="noindex"><link rel="alternate" hreflang="de" href="https://example.com/de/">';
    const result = await invalidHeadRule.run(page(head));
    expect(result.status).toBe('fail');
    expect(result.details?.misplaced).toEqual(['canonical', 'hreflang']);
    expect(result.details?.robotsAfterBreak).toMatch(/Google reads robots meta tags in <body> too/);
    expect(result.details?.closedBy).toBe('<div>');
  });

  it.each([
    ['canonical', '<link rel="canonical" href="https://example.com/">'],
    ['hreflang', '<link rel="alternate" hreflang="de" href="https://example.com/de/">'],
  ])('fails on a %s tag alone after the break', async (label, tag) => {
    const result = await invalidHeadRule.run(page(`<title>T</title><div>promo</div>${tag}`));
    expect(result.status).toBe('fail');
    expect(result.details?.misplaced).toEqual([label]);
  });

  it('only warns on a robots meta tag after the break, which Google reads in <body> too', async () => {
    const result = await invalidHeadRule.run(page('<title>T</title><div>promo</div><meta name="robots" content="noindex">'));
    expect(result.status).toBe('warn');
    expect(result.details?.misplaced).toEqual([]);
    expect(result.details?.robotsAfterBreak).toBeDefined();
  });

  it('only warns when those tags come before the break', async () => {
    const head = '<link rel="canonical" href="https://example.com/"><meta name="robots" content="index"><title>T</title><div>promo</div><meta name="description" content="d">';
    expect((await invalidHeadRule.run(page(head))).status).toBe('warn');
  });

  it('does not judge a document with no written <head>', async () => {
    const result = await invalidHeadRule.run(createTestContext('<title>T</title><div>x</div><link rel="canonical" href="/">'));
    expect(result.status).toBe('pass');
  });

  // Both tags may be omitted (WHATWG HTML, "Optional tags"): the head then
  // ends where the body's content starts, and what follows is body
  it.each([
    ['an element', '<header>Site</header><p>Hello</p>'],
    ['text', 'Hello <b>world</b>'],
  ])('ends a written <head> with no </head> and no <body> at %s, which is no break', async (_label, content) => {
    const html =
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>T</title><link rel="canonical" href="https://example.com/">` +
      `${content}<meta name="description" content="In body"><meta property="og:title" content="In body"></html>`;
    const context = createTestContext(html);
    const layout = scanHead(html);
    expect(layout.headBreak).toBeNull();
    expect(layout.end).toBe(html.indexOf(content));
    expect(layout.tags.map((tag) => tag.name)).toEqual(['meta', 'title', 'link']);
    expect((await invalidHeadRule.run(context)).status).toBe('pass');
    expect((await metaInBodyRule.run(context)).status).toBe('fail');
  });
});

describe('scanHead', () => {
  it('ends a written head at </head> and records the tags written in it', () => {
    const html = '<!DOCTYPE html><html><head><title>A <div> in a title</title><meta property="og:title" content="T &amp; U"></head><body><meta name="twitter:card" content="summary"></body></html>';
    const layout = scanHead(html);
    expect(layout.written).toBe(true);
    expect(layout.headBreak).toBeNull();
    expect(layout.tags.map((tag) => tag.name)).toEqual(['title', 'meta']);
    expect(layout.tags[1].attrs['content']).toBe('T & U');
    expect(layout.bodyShareTags.map((tag) => tag.attrs['name'])).toEqual(['twitter:card']);
  });

  it('does not break on a <noscript> tracking pixel or a doctype', () => {
    const html = '<!doctype html>\n<html><head><noscript><img height="1" width="1" src="https://example.com/px"></noscript><link rel="canonical" href="/"></head></html>';
    expect(scanHead(html).headBreak).toBeNull();
  });

  it('names the element that closes the head, with its line', () => {
    const html = '<html><head>\n<title>T</title>\n<div>x</div>\n<link rel="canonical" href="/"></head></html>';
    const layout = scanHead(html);
    expect(layout.headBreak).toMatchObject({ closedBy: '<div>', line: 3 });
    expect(layout.tags.some((tag) => tag.name === 'link')).toBe(true);
  });

  it('keeps metadata written between </head> and <body> in the head, as the parser does', () => {
    const html =
      '<html><head><title>T</title></head>\n<!-- x --><meta property="og:title" content="T"><link rel="canonical" href="/"><script>var a = "<div>";</script>\n' +
      '<body><meta name="twitter:card" content="summary"></body></html>';
    const layout = scanHead(html);
    expect(layout.headBreak).toBeNull();
    expect(layout.tags.map((tag) => tag.name)).toEqual(['title', 'meta', 'link', 'script']);
    expect(layout.bodyShareTags.map((tag) => tag.attrs['name'])).toEqual(['twitter:card']);
  });

  it.each([
    ['another element', '<div>x</div>'],
    ['text', 'Hello '],
    ['a <noscript>, which the parser no longer puts in the head there', '<noscript>x</noscript>'],
  ])('ends the head after </head> at %s', (_label, content) => {
    const html = `<html><head><title>T</title></head><meta property="og:title" content="T">${content}<meta property="og:image" content="i.png"></html>`;
    const layout = scanHead(html);
    expect(layout.headBreak).toBeNull();
    expect(layout.end).toBe(html.indexOf(content));
    expect(layout.tags.filter((tag) => tag.name === 'meta')).toHaveLength(1);
    expect(layout.bodyShareTags.map((tag) => tag.attrs['property'])).toEqual(['og:image']);
  });

  it('ends an implied head at the first body content, which is no break', () => {
    const html = '<meta property="og:title" content="T"><p>Hello</p><meta property="og:image" content="i.png">';
    const layout = scanHead(html);
    expect(layout.written).toBe(false);
    expect(layout.headBreak).toBeNull();
    expect(layout.tags).toHaveLength(1);
    expect(layout.bodyShareTags).toHaveLength(1);
  });
});
