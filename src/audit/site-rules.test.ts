/**
 * Which rules run while the crawl does. A rule that reads the whole site must
 * be found out whatever it does with the error, and the list that spares the
 * first attempt must match what the rules read.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import * as cheerio from 'cheerio';
import type { AuditContext, AuditRule } from '../types.js';
import { createAuditContext } from '../crawler/fetcher.js';
import { getAllRules, getRuleById } from '../rules/registry.js';
import { loadAllRules } from '../rules/loader.js';
import { indexSelections } from '../pages/page-document.js';
import { ANY_COVERAGE_RULES, COVERAGE_RULES } from './coverage-rules.js';
import { RENDERED_HTML_RULES, SERVED_HTML_RULES } from './html-rules.js';
import { SITE_FIELDS, SITE_ON_SOME_PAGES, SITE_RULES, pageOnlyViews } from './site-rules.js';

/** A page with something for most rules to look at */
const FULL = `<!doctype html><html lang="en"><head><title>Blue widgets and how to choose one</title>
<meta name="description" content="A guide to blue widgets, their sizes and prices, and how to pick the right one.">
<meta name="robots" content="index, follow"><link rel="canonical" href="https://example.com/other">
<link rel="alternate" hreflang="de" href="https://example.com/de/a"><link rel="alternate" hreflang="en" href="https://example.com/a">
<link rel="alternate" hreflang="x-default" href="https://example.com/a"><link rel="next" href="https://example.com/a?page=3">
<link rel="prev" href="https://example.com/a?page=1"><link rel="amphtml" href="https://example.com/a/amp">
<link rel="alternate" media="only screen and (max-width: 640px)" href="https://m.example.com/a">
<link rel="alternate" type="text/markdown" href="/a.md"><link rel="alternate" type="application/rss+xml" href="/feed.xml">
<link rel="icon" href="/favicon.ico"><link rel="manifest" href="/site.webmanifest"><link rel="stylesheet" href="/style.css">
<meta property="og:title" content="Blue widgets"><meta property="og:description" content="All about them">
<meta property="og:url" content="https://example.com/a"><meta property="og:image" content="https://cdn.example.net/share.png">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="/share.png"><meta name="twitter:title" content="Widgets">
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Organization","@id":"https://example.com/#org","name":"Widgets Ltd","url":"https://example.com/","logo":"https://example.com/logo.png"},{"@type":"WebSite","url":"https://example.com/","name":"Widgets","potentialAction":{"@type":"SearchAction","target":"https://example.com/?q={q}","query-input":"required name=q"}},{"@type":"Article","headline":"Blue widgets","image":"https://example.com/i.png","author":{"@type":"Person","name":"Ada"},"datePublished":"2026-01-01"}]}</script>
</head><body><nav><a href="/">Home</a><a href="/about">About</a></nav><main><h1>Blue widgets</h1>
<p>${'Widgets come in many sizes and every size has its own use around the house. '.repeat(20)}</p>
<img src="/a.png" alt="A widget" width="100" height="100"><img src="https://cdn.example.net/b.jpg" alt="">
<a href="/b">Another page</a><a href="https://example.com/c/">Third</a><a href="https://other.example/x">Elsewhere</a>
<a href="/guide.pdf">The guide (PDF)</a><a href="http://example.com/d">Plain http</a><a href="/out/1469" rel="nofollow">Advert</a></main>
<footer><a href="/privacy">Privacy policy</a><a href="/terms">Terms of service</a><a href="/contact">Contact</a></footer></body></html>`;

const HTML: Array<[string, string, string]> = [
  ['a full page', 'https://example.com/a', FULL],
  ['a later page of a series', 'https://example.com/a?page=2', FULL.replace(/<link rel="canonical"[^>]*>/, '')],
  ['the home page', 'https://example.com/', FULL.replace('https://example.com/other', 'https://example.com/')],
  ['a www page', 'https://www.example.com/a', FULL],
  ['an http page', 'http://example.com/a', FULL],
  ['a noindex page', 'https://example.com/n', FULL.replace('index, follow', 'noindex')],
  ['a page under a language folder', 'https://example.com/de/docs/a', '<html lang="de"><body><a href="/docs/a">English</a></body></html>'],
  ['a bare page', 'https://example.com/bare', '<html><body><p>Hello</p></body></html>'],
];

function contextOf(url: string, html: string): AuditContext {
  const context = createAuditContext(url, {
    html,
    $: indexSelections(cheerio.load(html)),
    headers: { 'content-type': 'text/html' },
    statusCode: 200,
    responseTime: 100,
    cookies: [],
    redirectChain: [{ url, statusCode: 200 }],
  });
  context.renderedHtml = html;
  context.rendered$ = indexSelections(cheerio.load(html));
  context.renderDiagnostics = {
    pageErrors: [],
    consoleMessages: [],
    failedRequests: [{ url: new URL('/brand.woff2', url).href, resourceType: 'font', method: 'GET', failure: 'HTTP 404', statusCode: 404 }],
  };
  context.probes = { imageSizing: { images: [], notLoaded: [{ src: new URL('/lazy.png', url).href, width: 100, height: 100 }], notLoadedCount: 1 } };
  context.robotsTxt = { url: 'https://example.com/robots.txt', origin: new URL(url).origin, status: 200, outcome: 'ok', content: 'User-agent: *\nDisallow: /private\n' } as AuditContext['robotsTxt'];
  context.robotsTxtStatus = 'ok';
  context.robotsTxtContent = 'User-agent: *\nDisallow: /private\n';
  context.now = Date.UTC(2026, 11, 25);
  return context;
}

async function reachesForSite(rule: AuditRule, context: AuditContext): Promise<boolean> {
  const watch = pageOnlyViews(context)();
  try {
    await rule.run(watch.view);
  } catch {
    // Only what it read matters here
  }
  return watch.touchedSite();
}

describe('the rules that wait for the crawl to end', () => {
  beforeAll(() => loadAllRules());

  it('lists every rule that reads site data or makes requests', async () => {
    const found = new Set<string>();
    for (const [, url, html] of HTML) {
      for (const rule of getAllRules()) {
        if (await reachesForSite(rule, contextOf(url, html))) found.add(rule.id);
      }
    }
    expect([...found].filter((id) => !SITE_RULES.has(id) && !SITE_ON_SOME_PAGES.has(id)).sort(), 'add these to SITE_RULES').toEqual([]);
    expect([...SITE_RULES].filter((id) => !getRuleById(id)), 'no such rule').toEqual([]);
    expect([...SITE_RULES].filter((id) => !found.has(id)).sort(), 'these read their page alone').toEqual([]);
  });

  it('are each either judged by the rest of the crawl or not', () => {
    const [coverage, any] = [[...COVERAGE_RULES], [...ANY_COVERAGE_RULES]];
    expect([...SITE_RULES].filter((id) => !COVERAGE_RULES.has(id) && !ANY_COVERAGE_RULES.has(id)), 'add these to coverage-rules.ts').toEqual([]);
    expect([...coverage, ...any].filter((id) => !SITE_RULES.has(id)), 'not in SITE_RULES').toEqual([]);
    expect(coverage.filter((id) => ANY_COVERAGE_RULES.has(id)), 'in both').toEqual([]);
  });

  it('has a slow page wait for its second timing, and no other page', async () => {
    const ids = ['perf-response-time', 'cwv-ttfb', 'cwv-lcp', 'cwv-fcp', 'perf-lcp-subparts', 'technical-timeout'];
    const waiting = async (responseTime: number, cwv: AuditContext['cwv']) => {
      const context = Object.assign(contextOf('https://example.com/a', FULL), { responseTime, cwv });
      const found: string[] = [];
      for (const id of ids) if (await reachesForSite(getRuleById(id)!, context)) found.push(id);
      return found;
    };
    expect(await waiting(4000, {})).toEqual(['perf-response-time', 'technical-timeout']);
    expect(await waiting(4000, { ttfb: 4000, fcp: 5000, lcp: 5000 })).toEqual(ids);
    expect(await waiting(300, { ttfb: 300, fcp: 5000, lcp: 5000 })).toEqual([]);
  });

  it('has a copy, a missing link and a missing description wait, and no other page', async () => {
    const LINKS = '<a href="/about">About us</a><a href="/contact">Contact</a><a href="/privacy">Privacy policy</a><a href="/terms">Terms of service</a>';
    const ARTICLE = '<script type="application/ld+json">{"@type":"BlogPosting","headline":"Lamps"}</script>';
    const waiting = async (canonical: string, footer: string, head = `<meta name="description" content="${'Lamps shine. Buy lamps, sell lamps, clean lamps daily. '.repeat(9)}">`) => {
      const words = 'Lamps shine. Buy lamps, sell lamps, clean lamps daily. ';
      const html = `<html lang="en"><head><title>${words.repeat(3)}</title>${head}<link rel="canonical" href="${canonical}"></head>
<body><div><h1>Lamps</h1><p>${words.repeat(30)}</p><button class="add-to-cart">Add to cart</button></div><footer>${footer}</footer></body></html>`;
      const found: string[] = [];
      for (const id of SITE_ON_SOME_PAGES) if (await reachesForSite(getRuleById(id)!, contextOf('https://example.com/blog/lamps/short', html))) found.push(id);
      return found.sort();
    };
    const all = [...SITE_ON_SOME_PAGES].sort();
    const links = all.filter((id) => id.startsWith('eeat-') && id !== 'eeat-editorial-policy');
    const own = 'https://example.com/blog/lamps/short';
    expect(await waiting(own, LINKS)).toEqual([]);
    expect(await waiting('https://example.com/all-lamps', LINKS)).toEqual(all.filter((id) => !id.startsWith('eeat-') && id !== 'core-description-present'));
    expect(await waiting('https://example.com/all-lamps', LINKS, '')).toContain('core-description-present');
    expect(await waiting(own, LINKS, '')).toEqual([]);
    expect(await waiting(own, '<a href="/legal">Legal notice</a>')).toEqual(links);
    expect(await waiting(own, LINKS, ARTICLE)).toEqual(['eeat-editorial-policy']);
    expect([...SITE_ON_SOME_PAGES].filter((id) => SITE_RULES.has(id)), 'these wait on every page').toEqual([]);
  });

  it('catches a rule that swallows the error, and tells rules apart', async () => {
    const context = contextOf('https://example.com/a', FULL);
    const views = pageOnlyViews(context);
    const quiet = views();
    const honest = views();
    try {
      void quiet.view.site;
    } catch {
      // Swallowed, as a rule with its own try/catch would
    }
    expect(honest.view.$('h1').text()).toBe('Blue widgets');
    expect(quiet.touchedSite()).toBe(true);
    expect(honest.touchedSite()).toBe(false);
  });

  it('leaves the page itself untouched', () => {
    const context = contextOf('https://example.com/a', FULL);
    pageOnlyViews(context)();
    for (const field of SITE_FIELDS) expect(() => context[field]).not.toThrow();
  });
});

/** What the served HTML gives a page. `statusCode` and what the page is taken for are the same wherever a comparison reads the list */
const FROM_HTML = new Set(['url', 'finalUrl', 'baseUrl', 'html', '$', 'links', 'images', 'files', 'invalidLinks', 'specialLinks', 'figures', 'inlineSvgs', 'pictureElements', 'isInternalHost', 'statusCode', 'staging']);
const FROM_DOM = new Set(['rendered$', 'renderedHtml']);
/** `x-robots-tag` is in the page's indexability; the others only tell a bot wall from the page, and that has its own status */
const HEADERS = new Set(['x-robots-tag', 'refresh', 'content-type', 'cf-mitigated', 'x-amzn-waf-action']);
/** Read nothing else on these pages, and are still not decided by the HTML alone */
const NOT_BY_HTML = [
  'content-mime-type', 'core-nosnippet', 'core-obsolete-robots-directives', 'core-preview-directives', 'core-robots-directive-mismatch', 'core-robots-meta', 'core-unavailable-after',
  'geo-noai-signals', 'images-lazy-loading', 'redirect-http-refresh', 'social-og-image-size', 'technical-4xx-non-404', 'technical-bad-content-type', 'technical-server-error',
];

/** The fields of the page a rule reads, and the headers as `header:name` */
async function readsOf(rule: AuditRule, context: AuditContext): Promise<Set<string>> {
  const reads = new Set<string>();
  const headers = new Proxy(context.headers, {
    get: (target, name) => (typeof name === 'string' && reads.add(`header:${name.toLowerCase()}`), Reflect.get(target, name)),
    ownKeys: (target) => (reads.add('header:*'), Reflect.ownKeys(target)),
  });
  const view = new Proxy(context, {
    get(target, name) {
      if (name === 'headers') return headers;
      if (typeof name === 'string') reads.add(name);
      return Reflect.get(target, name);
    },
  });
  try {
    await rule.run(view);
  } catch {
    // Only what it read matters here
  }
  return reads;
}

describe('the rules a page\'s HTML decides alone', () => {
  /** `header:*`: a check that reads the rendered DOM first copies all headers, to tell a bot wall */
  const beside = (reads: Set<string>) => [...reads].filter((name) => !(name === 'header:*' && reads.has('rendered$')) && !FROM_HTML.has(name) && !FROM_DOM.has(name) && !(name.startsWith('header:') && HEADERS.has(name.slice(7))));

  it('read nothing beside it, and every other rule does', async () => {
    // The others may make requests, and this gives them the whole page to make them with
    const rules = getAllRules().filter((rule) => !SITE_RULES.has(rule.id));
    const request = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('no requests here'));
    const reads = new Map(rules.map((rule) => [rule.id, new Set<string>()]));
    for (const [, url, html] of HTML) {
      for (const rule of rules) for (const name of await readsOf(rule, contextOf(url, html))) reads.get(rule.id)!.add(name);
    }
    expect(request).not.toHaveBeenCalled();
    request.mockRestore();
    const listed = [...SERVED_HTML_RULES, ...RENDERED_HTML_RULES];
    expect(listed.filter((id) => !getRuleById(id)), 'no such rule').toEqual([]);
    expect(new Set(listed).size, 'listed twice').toBe(listed.length);
    expect(listed.filter((id) => SITE_RULES.has(id)), 'these read the site').toEqual([]);
    // A canonical may come in the `Link` header, and is in the page's indexability either way
    const more = (id: string) => beside(reads.get(id)!).filter((name) => !(['site', 'header:link'].includes(name) && SITE_ON_SOME_PAGES.has(id)));
    expect(listed.filter((id) => more(id).length > 0).map((id) => [id, more(id)]), 'these read more than the HTML').toEqual([]);
    expect([...SERVED_HTML_RULES].filter((id) => [...FROM_DOM].some((name) => reads.get(id)!.has(name))), 'move these to RENDERED').toEqual([]);
    const others = [...reads].filter(([id, read]) => !listed.includes(id) && beside(read).length === 0).map(([id]) => id);
    expect(others.sort(), 'add these to html-rules.ts, or to NOT_BY_HTML').toEqual(NOT_BY_HTML);
  });
});
