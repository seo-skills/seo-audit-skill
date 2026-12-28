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

import { contentSignalsRule } from './content-signals.js';
import { contentStructureRule } from './content-structure.js';
import { llmsTxtRule } from './llms-txt.js';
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

describe('geo-llms-txt', () => {
  const link = page('<a href="/llms.txt">llms.txt</a>');
  it('warns when the file the page links to is the HTML of the app', async () => {
    answers.set('https://example.com/llms.txt', { status: 200, contentType: 'text/html', body: '<!doctype html>' });
    expect((await llmsTxtRule.run(link)).status).toBe('warn');
    answers.set('https://example.com/llms.txt', { status: 404, contentType: 'text/plain', body: '' });
    expect((await llmsTxtRule.run(link)).message).toContain('answers 404');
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
  });
});

describe('legal-cookie-consent', () => {
  const GTM = "<script>(function(w,d,s,l,i){j.src='https://www.googletagmanager.com/gtm.js?id='+i})(window,document,'script','dataLayer','GTM-X');</script>";
  it('sees a tag manager loaded by an inline script or a noscript frame', async () => {
    expect((await cookieConsentRule.run(page(GTM))).status).toBe('warn');
    expect((await cookieConsentRule.run(page('<noscript><iframe src="https://www.googletagmanager.com/ns.html?id=GTM-X"></iframe></noscript>'))).status).toBe('warn');
    expect((await cookieConsentRule.run(page('<script type="application/ld+json">{"url":"https://www.googletagmanager.com"}</script>'))).status).toBe('pass');
  });
  it('finds the banner a script adds to the rendered page', async () => {
    const rendered$ = cheerio.load('<div class="docs-cookies-popup">This site uses cookies</div>');
    expect((await cookieConsentRule.run(page(GTM, { rendered$ }))).details).toMatchObject({ hasConsent: true });
  });
  it('does not take the checkbox of a comment form for a consent banner', async () => {
    expect((await cookieConsentRule.run(page(`${GTM}<form class="comment-form"><p class="comment-form-cookies-consent"></p></form>`))).status).toBe('warn');
  });
});
