/**
 * Which rules run while the crawl does. A rule that reads the whole site must
 * be found out whatever it does with the error, and the list that spares the
 * first attempt must match what the rules read.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import * as cheerio from 'cheerio';
import type { AuditContext, AuditRule } from '../types.js';
import { createAuditContext } from '../crawler/fetcher.js';
import { getAllRules, getRuleById } from '../rules/registry.js';
import { loadAllRules } from '../rules/loader.js';
import { indexSelections } from '../pages/page-document.js';
import { SITE_FIELDS, SITE_RULES, pageOnlyViews } from './site-rules.js';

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
    expect([...found].filter((id) => !SITE_RULES.has(id)).sort(), 'add these to SITE_RULES').toEqual([]);
    expect([...SITE_RULES].filter((id) => !getRuleById(id)), 'no such rule').toEqual([]);
    expect([...SITE_RULES].filter((id) => !found.has(id)).sort(), 'these read their page alone').toEqual([]);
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
