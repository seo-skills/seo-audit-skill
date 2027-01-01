import { afterEach, describe, expect, it, vi } from 'vitest';
import * as cheerio from 'cheerio';
import type { CheerioAPI } from 'cheerio';
import type { AnyNode } from 'domhandler';
import { indexSelections, oncePerDocument, subjectTags } from './page-document.js';
import { parkPage, openPage, releasePage } from '../crawler/park.js';
import { loadAllRules } from '../rules/loader.js';
import { getAllRules } from '../rules/registry.js';
import { createTestContext } from '../testing/test-context.js';
import { collectVisibleText } from '../rules/content/utils/visible-text.js';
import { extractMainContent, NON_CONTENT_SELECTOR } from '../rules/content/utils/text-extractor.js';
import { calculateDomStats } from '../rules/perf/dom-size.js';

afterEach(() => vi.unstubAllGlobals());

/** Markup that the shortcuts could get wrong: nesting, svg case, templates, odd quoting, repeats */
const PAGE = `<!doctype html><html lang="en"><head><title>Shop, sale</title>
<meta name="description" content="a, b"><META NAME="Robots" content="index"><link rel="canonical" href="https://example.com/a">
<link rel="alternate" hreflang="de" href="/de"><style>.a > .b { color: red }</style>
<script type="application/ld+json">{"@type":"Product","name":"x","offers":{"price":"1"}}</script></head>
<body class="Home page"><header id="top"><nav class="nav main"><a href="/">Home</a><a>no href</a><a href=""></a></nav></header>
<main><h1>One</h1><p>lead <a href="/x" rel="nofollow author"><div>block <span><p>deep</p></span></div></a></p>
<h2></h2><article class="post"><h3>By <span class="author-name">Ann</span></h3><img src="/a.png" alt="Visa"><img alt=""><IMG SRC="">
<svg viewBox="0 0 1 1"><title>icon</title><linearGradient id="g"/><a href="/svg"><text>t</text></a></svg>
<form action="/login"><label for="e">Mail</label><input id="e" type="EMAIL"><input type="hidden"><button>Sign in</button><button></button></form>
<table><tr><td>1<td>2</table><template><p class="in-template">inert</p></template><pre>code {{x}}</pre>
<div id="dup" class="trusted-by"></div><div id="dup" role="button" aria-labl="x"></div><details><summary>Q</summary>A</details></article></main>
<aside class="sidebar">side</aside><footer role="contentinfo">© 2026 <a href="/privacy">Privacy</a><a href="mailto:a@b.co">m</a></footer></body></html>`;

/** Each match as its place in the document, so two parses can be compared */
function places($: CheerioAPI, selector: string): number[] {
  const all = new Map($.root().find('*').toArray().map((el, i) => [el as AnyNode, i]));
  return $(selector).toArray().map((el) => all.get(el)!);
}

/** Every selector the rules ask of a whole document */
async function selectorsRulesUse(html: string): Promise<{ selectors: Set<string>; before: string; after: string }> {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 404 })));
  await loadAllRules();
  const $ = cheerio.load(html);
  const root = $.root()[0];
  const selectors = new Set<string>();
  const prototype = $.prototype as { find: (this: { 0: unknown }, s: unknown) => unknown };
  const find = prototype.find;
  prototype.find = function (s) {
    if (typeof s === 'string' && this[0] === root) selectors.add(s);
    return find.call(this, s);
  };
  const context = createTestContext(html, { url: 'https://example.com/a', $, rendered$: $, renderedHtml: html });
  const before = $.html();
  for (const rule of getAllRules()) await Promise.resolve(rule.run(context)).catch(() => undefined);
  return { selectors, before, after: $.html() };
}

describe('indexSelections', () => {
  it('finds what cheerio finds, in the same order, for every selector the rules use', async () => {
    const { selectors, before, after } = await selectorsRulesUse(PAGE);
    expect(selectors.size).toBeGreaterThan(300);
    // The shortcuts and the per-document memos hold because no rule changes the page
    expect(after).toBe(before);

    const plain = cheerio.load(PAGE);
    const indexed = indexSelections(cheerio.load(PAGE));
    for (const selector of selectors) {
      const expected = places(plain, selector);
      expect(places(indexed, selector), selector).toEqual(expected);
      expect(places(indexed, selector), `${selector} (again)`).toEqual(expected);
    }
  }, 30000);

  it.each([
    'a, img', 'img, a', 'nav > a', 'nav a[href]', 'div > span > p', 'input[type="email"]', 'meta[name="robots" i]', 'a[rel~="author"]',
    'body.Home', 'div#dup.trusted-by', 'a:first', 'a:eq(1)', 'td:last', 'td:first-child', 'h1 + p', 'h1 ~ *', ':root > body', '*',
    'title:not(svg title)', 'button:contains("Sign")', 'p:has(a)', 'lineargradient', 'linearGradient', 'a:not(:first)', 'absent', 'a, a', '> html',
  ])('%s', (selector) => {
    expect(places(indexSelections(cheerio.load(PAGE)), selector)).toEqual(places(cheerio.load(PAGE), selector));
  });

  it('reports a selector cheerio cannot read, and leaves a search under an element alone', () => {
    const $ = indexSelections(cheerio.load(PAGE));
    for (const bad of ['a,', 'a[', 'a >> b']) expect(() => $(bad), bad).toThrow();
    expect($('nav').find('a').length).toBe(3);
    expect($('a', 'nav').length).toBe(3);
    expect($('nav a').first().text()).toBe('Home');
    expect($('nav').end().length).toBe(1);
  });

  it('climbs to what cheerio climbs to, from every element, for every selector the rules use', async () => {
    const { selectors } = await selectorsRulesUse(PAGE);
    const plain = cheerio.load(PAGE);
    const indexed = indexSelections(cheerio.load(PAGE));
    const outline = ($: CheerioAPI) => new Map<AnyNode, number>($('*').toArray().map((el, i) => [el, i]));
    const [from, to] = [outline(plain), outline(indexed)];
    const starts = [...from.keys()];
    const same = [...to.keys()];
    for (const selector of [...selectors, 'nav, header', '.nav a', ':not(body)', '[class]:not(a)', 'p:has(span)']) {
      // Asked of each element in turn, so the first answers are cheerio's own and the rest looked up
      const wanted = starts.map((el) => plain(el).closest(selector).toArray().map((at) => from.get(at)));
      expect(same.map((el) => indexed(el).closest(selector).toArray().map((at) => to.get(at))), selector).toEqual(wanted);
      expect(indexed('a, p').closest(selector).toArray().map((at) => to.get(at)), selector).toEqual(plain('a, p').closest(selector).toArray().map((at) => from.get(at)));
    }
    // A part cut from the page, and one in a template, still climb
    for (let i = 0; i < 20; i++) expect(indexed('<nav><i></i></nav>').find('i').closest('nav').length).toBe(1);
    const text = indexed('span').contents().first();
    expect(text.closest('p').length).toBe(plain('span').contents().first().closest('p').length);
  });

  it('walks the document once however often a selector is asked', () => {
    const $ = cheerio.load(PAGE);
    const walk = vi.spyOn($.prototype as { find: () => unknown }, 'find');
    indexSelections($);
    for (let i = 0; i < 3; i++) for (const s of ['a[href]', 'img', '[class*="author"]']) $(s);
    expect(walk).toHaveBeenCalledTimes(1);
  });

  it('serves a parked page, and is dropped with its document', () => {
    const context = createTestContext(PAGE);
    parkPage(context);
    openPage(context);
    const first = context.$;
    expect(first('a').length).toBe(cheerio.load(PAGE)('a').length);
    expect(Object.hasOwn(first.prototype, 'find')).toBe(true);
    releasePage(context);
    expect(context.$).not.toBe(first);
  });
});

describe('subjectTags', () => {
  it('names the tags a selector can match', () => {
    expect(subjectTags('a[href], nav > img.logo , ul li')).toEqual(['a', 'img', 'li']);
    expect(subjectTags('meta[content="a, b > c"]')).toEqual(['meta']);
  });
  it('gives up on what it does not read', () => {
    for (const s of ['.a', '[href]', 'a:not(b)', 'a + b', 'a,', '*', 'a[href], .b', 'a[x=y]']) expect(subjectTags(s), s).toBeNull();
  });
});

describe('oncePerDocument', () => {
  it('computes once per document, a missing value included', () => {
    const compute = vi.fn(() => undefined);
    const read = oncePerDocument(compute);
    const [a, b] = [cheerio.load('a'), cheerio.load('b')];
    read(a);
    read(a);
    read(b);
    expect(compute).toHaveBeenCalledTimes(2);
  });
});

/** The readings these replaced, as they were */
function visibleTextBefore($: CheerioAPI): string[] {
  const chunks: string[] = [];
  const visit = (root: ReturnType<CheerioAPI>) => {
    root.contents().each((_, node) => {
      if (node.type !== 'text') return;
      const parent = node.parent;
      if (!parent || parent.type !== 'tag') return;
      if ($(parent).closest('script, style, noscript, textarea, svg, template, pre, code').length > 0) return;
      if ((node.data ?? '').trim().length > 0) chunks.push(node.data);
    });
  };
  visit($('body'));
  $('body *').each((_, el) => visit($(el)));
  return chunks;
}

const mainContentBefore = ($: CheerioAPI): string => {
  const body = $('body').clone();
  body.find('template:not([shadowrootmode])').remove();
  body.find(NON_CONTENT_SELECTOR).remove();
  return body.text().trim();
};

describe('one walk instead of one per element', () => {
  it('collects the same visible text, in the same order', () => {
    const $ = cheerio.load(PAGE.replace('<main>', '<main>loose<pre>a<b>b</b></pre><code>c</code><textarea>t</textarea>'));
    expect(collectVisibleText($)).toEqual(visibleTextBefore($));
    expect(collectVisibleText($).join('')).toContain('loose');
  });

  it('reads the same main content without copying the page', () => {
    const html = PAGE.replace('<main>', '<main>loose<!-- note --><template><nav>in template</nav><script>s()</script></template><noscript>n</noscript>');
    for (const $ of [cheerio.load(html), indexSelections(cheerio.load(html)), cheerio.load(html.replace('class="Home page"', 'class="nav"'))]) {
      // The reader puts a space where a block element ends; the words are the same
      const squeeze = (text: string) => text.replace(/\s+/g, '');
      expect(squeeze(extractMainContent($))).toBe(squeeze(mainContentBefore($)));
      expect(extractMainContent($)).toContain('loose');
    }
  });

  it('measures the same depth and widest element', () => {
    const $ = cheerio.load('<body><ul id="menu" class="x y"><li><a class="deep one"><b></b></a></li><li></li><li></li><li></li><li></li></ul><p>t</p></body>');
    expect(calculateDomStats($)).toEqual({ totalNodes: 9, maxDepth: 4, maxChildren: 5, deepestSelector: 'b', widestSelector: 'ul#menu' });
  });
});
