/**
 * Markup of sites these rules were not written against, shortened: what is not
 * a problem there, and beside it the nearest thing that is.
 */
import { describe, expect, it, vi } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { cookieConsentRule } from '../legal/cookie-consent.js';
import * as cheerio from 'cheerio';
import type { AuditContext } from '../../types.js';

const answers = vi.hoisted(() => new Map<string, { status: number; contentType: string; body: string }>());
vi.mock('./probe.js', async (original) => ({
  ...(await original<typeof import('./probe.js')>()),
  probeOnce: async (_: unknown, url: string) => answers.get(url) ?? null,
}));

import { blockedBots } from './blocked-bots.js';
import { contentSignalsRule } from './content-signals.js';
import { contentStructureRule } from './content-structure.js';
import { llmsTxtRule } from './llms-txt.js';
import { wellKnownAgentRule } from './well-known.js';
import { rslLicenseRule } from './rsl-license.js';
import { schemaDriftRule } from './schema-drift.js';
import { semanticHtmlRule } from './semantic-html.js';

const page = (body: string, extra: Partial<AuditContext> = {}) => createTestContext(body, extra);

describe('geo-schema-drift', () => {
  const graph = (...nodes: unknown[]) => `<script type="application/ld+json">${JSON.stringify({ '@graph': nodes })}</script><h1>Guides to layout</h1><p>Written for the web.</p>`;
  const org = { '@type': 'Organization', name: 'Guides', description: 'Zebras xylophone quantum marmalade orchestra' };
  it('does not look for the description of the organization on the page', async () => {
    expect((await schemaDriftRule.run(page(graph(org)))).status).toBe('pass');
  });
  it('names an author who is not shown as an author', async () => {
    const result = await schemaDriftRule.run(page(graph({ '@type': 'Person', '@id': '#chris', name: 'Chris Coyier' }, { '@type': 'Article', headline: 'Guides to layout', author: { '@id': '#chris' } })));
    expect(result).toMatchObject({ status: 'warn', details: { driftFields: [{ field: 'author.name' }] } });
  });
  it('still fails a headline and warns of a description that are not on the page', async () => {
    expect((await schemaDriftRule.run(page(graph({ '@type': 'Article', headline: 'Marmalade orchestras' })))).status).toBe('fail');
    expect((await schemaDriftRule.run(page(graph({ '@type': 'WebPage', description: org.description })))).status).toBe('warn');
  });
});

describe('geo-schema-drift, node by node', () => {
  const drift = (json: unknown) => schemaDriftRule.run(page(`<script type="application/ld+json">${JSON.stringify(json)}</script><h1>Guides to layout</h1>`));
  const article = { '@type': 'Article', headline: 'Marmalade orchestras' };
  it.each([
    ['a parent company', { '@type': 'Corporation', name: 'Zebra Holding Inc.', description: 'Quantum xylophones' }],
    ['a news publisher', { '@type': ['NewsMediaOrganization', 'Organization'], name: 'Zebra Holding Inc.' }],
    ['an embedded video', { '@type': 'VideoObject', name: 'Zebra walkthrough', description: 'Quantum xylophones' }],
  ])('does not take the name of %s for the headline', async (_, node) => {
    expect(await drift(node)).toMatchObject({ status: 'pass', message: expect.stringContaining('of the page itself') });
    expect(await drift({ '@graph': [node, article] })).toMatchObject({ status: 'fail', details: { driftFields: [{ schemaValue: article.headline }] } });
  });
  it('reads every node of a top-level array', async () => {
    expect(await drift([{ '@type': 'BreadcrumbList' }, article])).toMatchObject({ status: 'fail', details: { parsedSchemas: 2 } });
    expect(await drift([{ ...article, headline: 'Guides to layout' }])).toMatchObject({ status: 'pass', details: { totalChecks: 1 } });
    expect((await drift([{ '@graph': [article] }, null])).status).toBe('fail');
  });
});

describe('robots.txt that is not there', () => {
  it.each([['geo-content-signals', contentSignalsRule], ['geo-rsl-license', rslLicenseRule]] as const)('%s says so, and passes as a robots.txt without the line does', async (_, rule) => {
    expect(await rule.run(page('', { robotsTxtStatus: 'absent' }))).toMatchObject({ status: 'pass', message: expect.stringContaining('The site has no robots.txt') });
    expect(await rule.run(page('', { robotsTxtStatus: 'ok', robotsTxtContent: 'User-agent: *' }))).toMatchObject({ status: 'pass', message: expect.stringContaining('robots.txt has no') });
    expect((await rule.run(page('', { robotsTxtStatus: 'error' }))).status).toBe('not-measured');
  });
});

describe('geo-content-signals', () => {
  const blocked = async (robotsTxtContent: string) => ((await contentSignalsRule.run(page('', { robotsTxtContent }))).details as { blockedTrainingBots: string[] }).blockedTrainingBots;
  it('does not merge a group that only allows with the next', async () => {
    expect(await blocked('User-agent: GPTBot\nAllow: /\n\nUser-agent: BadBot\nDisallow: /')).toEqual([]);
    expect(await blocked('User-agent: GPTBot\nAllow: /\n\nUser-agent: *\nDisallow: /')).not.toContain('GPTBot');
  });
  it('still finds a bot blocked beside others', async () => {
    expect(await blocked('User-agent: GPTBot\nUser-agent: CCBot\nDisallow: /\n\nUser-agent: *\nAllow: /')).toEqual(['GPTBot', 'CCBot']);
  });
});

describe("files the page's Link header names", () => {
  const LINK = '</docs/llms.txt>; rel="llms-txt", </docs/.well-known/agent-card.json>; rel="agent-card"';
  const at = (link: string) => page('<p>Text</p>', { headers: { link } });

  it.each([[llmsTxtRule, '</docs/llms.txt>; rel="llms-txt"'], [wellKnownAgentRule, '/docs/.well-known/agent-card.json']] as const)('are found where they are, not only at the root', async (rule, named) => {
    for (const path of ['llms.txt', ...['mcp.json', 'mcp/server-card.json', 'agent-card.json', 'agent.json'].map((name) => `.well-known/${name}`)]) {
      answers.set(`https://example.com/${path}`, { status: 404, contentType: 'text/plain', body: '' });
    }
    const result = await rule.run(at(LINK));
    expect(result.status).toBe('pass');
    expect(JSON.stringify([result.message, result.details])).toContain(JSON.stringify(named).slice(1, -1));
    expect((await rule.run(at('</style.css>; rel="preload"'))).status).toBe('warn');
  });
});

describe('geo-llms-txt', () => {
  it('warns when the file a Link header names is not there', async () => {
    answers.clear();
    const named = page('<base href="https://example.com/else/"><p>Text</p>', { headers: { link: '<llms.txt>; rel="llms-txt"' }, url: 'https://example.com/docs/a' });
    answers.set('https://example.com/docs/llms.txt', { status: 404, contentType: 'text/plain', body: '' });
    expect(await llmsTxtRule.run(named)).toMatchObject({ status: 'warn', message: expect.stringContaining('https://example.com/docs/llms.txt, which answers 404') });
    answers.set('https://example.com/docs/llms.txt', { status: 200, contentType: 'text/plain', body: '# Docs' });
    expect((await llmsTxtRule.run(named)).status).toBe('pass');
  });
  const link = page('<a href="/llms.txt">llms.txt</a>');
  it('warns when the file the page links to is the HTML of the app', async () => {
    answers.set('https://example.com/llms.txt', { status: 200, contentType: 'text/html', body: '<!doctype html>' });
    expect((await llmsTxtRule.run(link)).status).toBe('warn');
    answers.set('https://example.com/llms.txt', { status: 404, contentType: 'text/plain', body: '' });
    expect((await llmsTxtRule.run(link)).message).toContain('answers 404');
  });
  it('names the one address it asked, not the whole site', async () => {
    answers.set('https://example.com/llms.txt', { status: 404, contentType: 'text/html', body: '' });
    const missing = (await llmsTxtRule.run(page('<p>Text</p>'))).message;
    expect(missing).toContain('No llms.txt at https://example.com/llms.txt (HTTP 404), and the page does not reference one');
    expect(missing).not.toContain('on the site');
  });
  it('advises the file, not a link that would lead nowhere', async () => {
    answers.set('https://example.com/llms.txt', { status: 404, contentType: 'text/html', body: '' });
    const { status, details } = await llmsTxtRule.run(page('<p>Text</p>'));
    expect(status).toBe('warn');
    expect(details?.recommendation).toMatch(/^Create \/llms\.txt/);
    expect(details?.recommendation).not.toContain('<link');
  });
  it('passes when it is there, or cannot be asked', async () => {
    answers.set('https://example.com/llms.txt', { status: 200, contentType: 'text/plain', body: '# Example' });
    expect((await llmsTxtRule.run(link)).status).toBe('pass');
    answers.clear();
    expect((await llmsTxtRule.run(link)).status).toBe('pass');
  });
});

describe('the structure of a page', () => {
  const REST = `<h1>Reviews</h1><h2>Phones</h2><p>${'word '.repeat(40)}</p><ul><li>a</li></ul>`;
  it('does not take product cards for the main content', async () => {
    const cards = '<article class="product-card"><h3>Phone</h3></article>'.repeat(5);
    expect((await contentStructureRule.run(page(REST + cards))).status).toBe('warn');
    expect((await contentStructureRule.run(page(`<article>${REST}</article>${cards}`))).status).toBe('pass');
    expect((await contentStructureRule.run(page(REST + `<article><p>${'word '.repeat(120)}</p></article>`.repeat(2)))).status).toBe('pass');
  });
  it('does not judge a page that forwards at once', async () => {
    const forward = page('<html><head><meta http-equiv="refresh" content="0; url=/overview"></head><body><pre>Redirecting</pre></body></html>');
    expect((await contentStructureRule.run(forward)).status).toBe('not-measured');
    expect((await semanticHtmlRule.run(forward)).status).toBe('not-measured');
    expect((await semanticHtmlRule.run(page('<div>Text</div>'))).status).toBe('fail');
    const marked = (role: string) => semanticHtmlRule.run(page(`<header>a</header><nav>b</nav><section ${role}>c</section>`));
    expect((await marked('role="main"')).details?.missingRecommended).not.toContain('main');
    expect((await marked('')).details?.missingRecommended).toContain('main');
  });
});

describe('legal-cookie-consent', () => {
  const GTM = "<script>(function(w,d,s,l,i){j.src='https://www.googletagmanager.com/gtm.js?id='+i})(window,document,'script','dataLayer','GTM-X');</script>";
  it('sees a tag manager loaded by an inline script or a noscript frame', async () => {
    const container = { status: 'not-measured', reason: 'needs-render', details: { hasTracking: true } };
    expect(await cookieConsentRule.run(page(GTM))).toMatchObject(container);
    expect(await cookieConsentRule.run(page('<noscript><iframe src="https://www.googletagmanager.com/ns.html?id=GTM-X"></iframe></noscript>'))).toMatchObject(container);
    // The site's own bundle may bring the banner as well
    const GTAG = '<script async src="https://www.googletagmanager.com/gtag/js?id=G-X"></script><script>gtag("config", "G-X")</script>';
    expect(await cookieConsentRule.run(page(`${GTAG}<script src="/main.js"></script>`))).toMatchObject(container);
    // Nothing here could; and a rendered page shows that nothing did
    expect((await cookieConsentRule.run(page(GTAG))).status).toBe('warn');
    const coverage = { js: [{ url: 'https://www.googletagmanager.com/gtm.js?id=GTM-X', totalBytes: 9, unusedBytes: 0 }], css: [] };
    expect((await cookieConsentRule.run(page(GTM, { rendered$: cheerio.load(GTM), coverage }))).status).toBe('warn');
    expect((await cookieConsentRule.run(page('<script type="application/ld+json">{"url":"https://www.googletagmanager.com"}</script>'))).status).toBe('pass');
  });
  it('reads the consent service a lazy loader names', async () => {
    const lazy = "<script>window.loadScriptLazy('https://bundles.efilli.com/site.com.prod.js');</script>";
    expect((await cookieConsentRule.run(page(GTM + lazy))).details).toMatchObject({ detected: ['Script: efilli.com'] });
    expect((await cookieConsentRule.run(page(`${GTM}<script type="application/json">{"u":"https://bundles.efilli.com/a.js"}</script>`))).status).toBe('not-measured');
  });
  it('finds the banner a script adds to the rendered page', async () => {
    const rendered$ = cheerio.load('<div class="docs-cookies-popup">This site uses cookies</div>');
    expect((await cookieConsentRule.run(page(GTM, { rendered$ }))).details).toMatchObject({ hasConsent: true });
  });
  it('does not take the checkbox of a comment form for a consent banner', async () => {
    expect((await cookieConsentRule.run(page(`${GTM}<form class="comment-form"><p class="comment-form-cookies-consent"></p></form>`))).status).toBe('not-measured');
  });
});

describe('bots a robots.txt keeps off the site', () => {
  const BOTS = ['GPTBot', 'CCBot', 'ClaudeBot'] as const;
  it.each([
    ['one group for several bots', 'User-agent: GPTBot\nUser-agent: CCBot\nDisallow: /', ['GPTBot', 'CCBot']],
    ['several bots with empty lines and remarks between them', 'User-agent: GPTBot # training\n\nUser-agent: CCBot\n# all\nDisallow: / # nothing', ['GPTBot', 'CCBot']],
    ['a bot let in where everybody is kept out', 'User-agent: *\nDisallow: /\n\nUser-agent: ClaudeBot\nAllow: /', ['GPTBot', 'CCBot']],
    ['a group that ends with its Allow line', 'User-agent: ClaudeBot\nAllow: /\nUser-agent: GPTBot\nDisallow: /', ['GPTBot']],
    ['one folder', 'User-agent: *\nDisallow: /wp-admin/', []],
    ['everything but one folder', 'User-agent: GPTBot\nDisallow: /\nAllow: /press/', ['GPTBot']],
  ])('%s', (_, content, blocked) => {
    expect(blockedBots(content, BOTS)).toEqual(blocked);
  });
});

describe('a second set of sites', () => {
  const GTAG = '<script async src="https://www.googletagmanager.com/gtag/js?id=G-CXX395KXNG"></script>';
  const page = (body: string, extra = {}) => createTestContext(`<html><body>${body}</body></html>`, extra);

  it.each([
    ['a chapter about consent prompts', `${GTAG}<h2 id="accessible-cookie-consent-prompts">Accessible Cookie Consent Prompts</h2>`, false],
    ['the section around that chapter', `${GTAG}<section id="cookie-consent"><h2>Cookie consent prompts</h2><p>Text</p></section>`, false],
    ['a component a script fills', `${GTAG}<div data-component="CookieBanner"></div>`, true],
    ['the settings link of a Turkish shop', `${GTAG}<a href="#">Çerez Ayarları</a>`, true],
    ['a bundle named for the banner', `${GTAG}<script type="module" src="/dist/partials-cookie-script-popup-C9JlYmIY.js"></script>`, true],
    ['a banner with a heading of its name', `${GTAG}<div id="cookie-notice"><h2>Cookie notice</h2><button>OK</button></div>`, true],
  ])('legal-cookie-consent: %s', async (_, body, consent) => {
    const details = (await cookieConsentRule.run(page(body, { rendered$: cheerio.load(body) }))).details;
    expect(details).toMatchObject({ hasConsent: consent });
  });

  it('legal-cookie-consent sees a Google tag served from the own site', async () => {
    const own = `<script>gtag('js', new Date()); gtag('config', 'G-EP331KDLPN');</script>`;
    expect((await cookieConsentRule.run(page(own))).status).toBe('warn');
    expect((await cookieConsentRule.run(page(`<script>w[l].push({'gtm.start': new Date()}); createElement('script')</script>`))).details).toMatchObject({ hasTracking: true });
    expect((await cookieConsentRule.run(page('<link rel="dns-prefetch" href="https://www.googletagmanager.com">'))).status).toBe('pass');
  });

  it('geo-schema-drift does not look for the name of the site in the page', async () => {
    const drift = async (node: object) => (await schemaDriftRule.run(page(`<h1>UNICEF</h1><script type="application/ld+json">${JSON.stringify(node)}</script>`))).status;
    expect(await drift({ '@type': 'WebSite', name: 'Kitapyurdu.com' })).toBe('pass');
    expect(await drift({ '@type': 'Article', headline: 'Something else entirely' })).toBe('fail');
  });

  it('geo-content-structure counts the words of Chinese paragraphs', async () => {
    const chinese = (times: number) => contentStructureRule.run(page(`<main><h1>你好</h1><h2>儿童</h2><p>${'联合国儿童基金会保护儿童的权利。'.repeat(times)}</p><ul><li>一</li></ul></main>`));
    expect((await chinese(8)).status).toBe('pass');
    expect((await chinese(1)).status).toBe('warn');
  });
});
