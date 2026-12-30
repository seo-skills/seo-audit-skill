import { describe, it, expect } from 'vitest';
import * as cheerio from 'cheerio';
import type { AuditContext, AuditRule } from '../../types.js';
import { createTestContext } from '../../testing/test-context.js';
import { canonicalPresentRule } from '../core/canonical-present.js';
import { descriptionPresentRule } from '../core/description-present.js';
import { ssrCheckRule } from './ssr-check.js';
import { blockedResourcesRule } from './blocked-resources.js';
import { failedRequestsRule } from './failed-requests.js';
import { canonicalMismatchRule } from './canonical-mismatch.js';
import { descriptionModifiedRule } from './description-modified.js';
import { h1ModifiedRule } from './h1-modified.js';
import { noindexMismatchRule } from './noindex-mismatch.js';
import { titleModifiedRule } from './title-modified.js';
import { renderedCanonicalRule } from './rendered-canonical.js';
import { renderedContentRule } from './rendered-content.js';
import { renderedDescriptionRule } from './rendered-description.js';
import { renderedH1Rule } from './rendered-h1.js';
import { renderedLinksRule } from './rendered-links.js';
import { renderedTitleRule } from './rendered-title.js';

const rendered = (html: string, dom: string, overrides: Partial<AuditContext> = {}) =>
  createTestContext(html, { renderedHtml: dom, rendered$: cheerio.load(dom), ...overrides });
const page = (body: string, head = '') => `<!DOCTYPE html><html><head><title>Quotes</title>${head}</head><body>${body}</body></html>`;
const QUOTES = '<div class="quote"><span class="text">It is our choices that show what we truly are.</span></div>'.repeat(20);
const SHELL = page('<h1>Quotes to Scrape</h1><a href="/login">Login</a><script>var data = [];for (var i in data) document.write("<div>" + i);</script>');

describe('a page an inline script writes, with no empty root element', () => {
  it('is not measured without a render', async () => {
    const result = await ssrCheckRule.run(createTestContext(SHELL));
    expect(result).toMatchObject({ status: 'not-measured', reason: 'needs-render' });
  });

  it('warns once a render shows where the text comes from', async () => {
    const result = await ssrCheckRule.run(rendered(SHELL, SHELL.replace('<script>', `${QUOTES}<script>`)));
    expect(result.status).toBe('warn');
    expect(result.message).toContain('client-side rendering');
  });

  it('passes a short page that has no script, or that a render left as it was', async () => {
    const login = page('<h1>Quotes to Scrape</h1><form>Username</form><script type="application/ld+json">{}</script>');
    expect((await ssrCheckRule.run(createTestContext(login))).status).toBe('pass');
    expect((await ssrCheckRule.run(rendered(SHELL, SHELL))).status).toBe('pass');
  });

  it('still fails an empty root without a render', async () => {
    expect((await ssrCheckRule.run(createTestContext(page('<div id="root"></div><script src="/app.js"></script>')))).status).toBe('fail');
  });
});

describe('a page that is only a meta refresh', () => {
  const REFRESH =
    '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Redirecting</title><meta http-equiv="refresh" content="0; url=/overview"></head><body><pre>Redirecting to <a href="/overview">/overview</a></pre></body></html>';
  const NEXT = page(
    `<h1>What is Angular?</h1>${QUOTES}${'<a href="/x">x</a>'.repeat(30)}`,
    '<link rel="canonical" href="https://example.com/overview"><meta name="description" content="The framework"><meta name="robots" content="noindex">'
  );
  const RULES: AuditRule[] = [
    canonicalMismatchRule, descriptionModifiedRule, h1ModifiedRule, noindexMismatchRule, titleModifiedRule, renderedCanonicalRule,
    renderedContentRule, renderedDescriptionRule, renderedH1Rule, renderedLinksRule, renderedTitleRule,
  ];

  it.each(RULES.map((rule) => [rule.id, rule] as const))('%s does not judge the page it led to', async (_, rule) => {
    const result = await rule.run(rendered(REFRESH, NEXT, { url: 'https://example.com/docs' }));
    expect(result).toMatchObject({ status: 'not-measured', reason: 'not-applicable', details: { refreshTarget: 'https://example.com/overview' } });
  });

  it('is not called server-side rendered', async () => {
    const result = await ssrCheckRule.run(createTestContext(REFRESH, { url: 'https://example.com/docs' }));
    expect(result).toMatchObject({ status: 'not-measured', reason: 'not-applicable' });
  });

  it('still compares when the refresh reloads the page itself, or has not fired', async () => {
    const reload = page('<h1>Scores</h1>', '<meta http-equiv="refresh" content="300">');
    const after = reload.replace('Scores', 'Live scores');
    expect((await h1ModifiedRule.run(rendered(reload, after))).status).toBe('warn');
    const later = page('<h1>Scores</h1>', '<meta http-equiv="refresh" content="60; url=/next">');
    expect((await h1ModifiedRule.run(rendered(later, later.replace('Scores', 'Live scores')))).status).toBe('warn');
  });

  it('still reports JavaScript that changes a page without a refresh', async () => {
    const result = await canonicalMismatchRule.run(
      rendered(page('', '<link rel="canonical" href="https://example.com/playground">'), page('', '<link rel="canonical" href="https://example.com/playground?templateId=0">'))
    );
    expect(result.status).toBe('fail');
  });
});

describe('an element missing after the render', () => {
  it('says whether a script removed it or the server never sent it', async () => {
    const without = await renderedCanonicalRule.run(rendered(page('x'), page('x')));
    expect(without).toMatchObject({ status: 'not-measured', details: { inRawHtml: false, countedUnder: 'core-canonical-present' } });
    expect(String(without.details?.['recommendation'])).toContain('the server sends');
    const removed = await renderedCanonicalRule.run(rendered(page('x', '<link rel="canonical" href="https://example.com/">'), page('x')));
    expect(removed).toMatchObject({ status: 'fail', details: { inRawHtml: true } });
  });

  it('asks for no canonical on a noindex page, as core-canonical-present does', async () => {
    const kept = page('x', '<meta name="robots" content="noindex, follow">');
    const result = await renderedCanonicalRule.run(rendered(kept, kept));
    expect(result).toMatchObject({ status: 'not-measured', reason: 'not-applicable' });
    expect(result.message).toBe('The page is noindex, so it needs no canonical');
    expect(result.message).toBe((await canonicalPresentRule.run(rendered(kept, kept))).message);
  });
});

describe('scripts robots.txt blocks', () => {
  const run = (robotsTxtContent: string, body: string) => blockedResourcesRule.run(createTestContext(page(body), { robotsTxtContent }));

  it('counts one file once, however many tags load it', async () => {
    const src = '/gb/en/ugc/leave-review/fragments/rr-leave-review.bundle.js';
    const result = await run('User-agent: *\nDisallow: */fragments/*', `<script src="${src}"></script><script src="https://example.com${src}"></script>`);
    expect(result.status).toBe('warn');
    expect(result.message).toContain('1 JavaScript resource ');
  });

  it('reads Allow, and the group for Googlebot, as Googlebot does', async () => {
    const script = '<script src="/recommendations/widget.js"></script>';
    expect((await run('User-agent: *\nDisallow: */recommendations/*\nAllow: */recommendations/*.js', script)).status).toBe('pass');
    expect((await run('User-agent: *\nDisallow: /\n\nUser-agent: Googlebot\nDisallow: /admin/', script)).status).toBe('pass');
    expect((await run('User-agent: *\nAllow: /\n\nUser-agent: Googlebot\nDisallow: /recommendations/', script)).status).toBe('warn');
  });
});

describe('failed requests', () => {
  const failed = (...types: string[]) =>
    failedRequestsRule.run(
      createTestContext(page('x'), {
        renderDiagnostics: { consoleMessages: [], pageErrors: [], failedRequests: types.map((resourceType) => ({ url: 'https://cdn.example/lib.d.ts', resourceType, failure: 'HTTP 404', method: 'GET' })) },
      })
    );

  it('are named by what they were', async () => {
    expect((await failed('fetch', 'fetch')).message).toContain('2 data requests failed');
    expect((await failed('script')).message).toContain('1 script/stylesheet request failed');
    expect((await failed('script', 'xhr')).message).toContain('2 script/stylesheet or data requests failed');
    expect((await failed('fetch')).status).toBe('fail');
  });

  it('say what the kinds that failed cost, and nothing of the others', async () => {
    const impact = async (...types: string[]) => String((await failed(...types)).details?.impact);
    expect(await impact('script')).toBe('A script that never loads cannot render the content it is responsible for.');
    expect(await impact('stylesheet')).toBe('A missing stylesheet can leave content hidden from a rendering crawler.');
    expect(await impact('script', 'image')).not.toContain('stylesheet');
    expect(await impact('script', 'fetch')).toMatch(/^A script .* What a script would have built from the missing data/);
    expect(await impact('document')).not.toContain('script');
  });
});

describe('js-rendered-description', () => {
  it('leaves a description the HTML never had to core-description-present, and says whether it was empty', async () => {
    const empty = page('<h1>Monitor</h1>', '<meta name="description" content="">');
    const none = page('<h1>Monitor</h1>');
    const result = await renderedDescriptionRule.run(rendered(empty, empty));
    expect(result).toMatchObject({ status: 'not-measured', details: { countedUnder: 'core-description-present' } });
    expect((await descriptionPresentRule.run(rendered(empty, empty))).status).toBe('fail');
    expect(result.message).toContain('an empty meta description');
    expect(result.details?.recommendation).toContain('without a value');
    expect((await renderedDescriptionRule.run(rendered(none, none))).message).toContain('has no meta description');
  });

  it('fails when a script lost the one the HTML had', async () => {
    const had = page('<h1>Monitor</h1>', '<meta name="description" content="Uptime for small teams">');
    const lost = await renderedDescriptionRule.run(rendered(had, page('<h1>Monitor</h1>')));
    expect(lost).toMatchObject({ status: 'fail', details: { inRawHtml: true } });
    expect((await renderedDescriptionRule.run(rendered(had, had.replace('Uptime for small teams', '')))).message).toContain('is empty');
  });
});
