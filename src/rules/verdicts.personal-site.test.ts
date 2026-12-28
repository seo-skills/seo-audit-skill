/**
 * Findings of a small personal site in two languages that were false alarms:
 * each case is what such a page holds, with the real problem beside it.
 */
import { describe, it, expect } from 'vitest';
import * as cheerio from 'cheerio';
import './loader.js';
import { getRuleById } from './registry.js';
import { createTestContext, createTestSite } from '../testing/test-context.js';
import type { AuditContext, FailedRequestInfo, RuleResult } from '../types.js';

const run = async (id: string, context: AuditContext): Promise<RuleResult> => getRuleById(id)!.run(context);
const page = (body: string, head = '') => `<html lang="en"><head><title>T</title>${head}</head><body>${body}</body></html>`;

describe('js-failed-requests', () => {
  const failed = (url: string, resourceType: string, failure: string): FailedRequestInfo => ({ url, resourceType, method: 'GET', failure });
  const judge = (failedRequests: FailedRequestInfo[], total?: number) =>
    run('js-failed-requests', createTestContext(page(''), {
      renderDiagnostics: { pageErrors: [], consoleMessages: [], failedRequests },
      ...(total !== undefined && { resourceLedger: { failedRequests: total } as AuditContext['resourceLedger'] }),
    }));
  const beacon = failed('https://region1.google-analytics.com/g/collect?v=2', 'fetch', 'net::ERR_ABORTED');

  it('counts a cancelled analytics beacon apart, and passes', async () => {
    const result = await judge([beacon], 1);
    expect(result.status).toBe('pass');
    expect(result.details).toMatchObject({ failedCount: 0, cancelledCount: 1 });
  });

  it('does not take a cancelled data request of the page for a failure', async () => {
    expect((await judge([failed('https://example.com/api/list', 'xhr', 'net::ERR_ABORTED')])).status).toBe('pass');
  });

  it('warns about a tracker that did not load, and does not fail the page', async () => {
    expect((await judge([failed('https://www.googletagmanager.com/gtag/js?id=G-1', 'script', 'net::ERR_NAME_NOT_RESOLVED')])).status).toBe('warn');
  });

  it('still fails for the data and the scripts of the page, beside a cancelled beacon', async () => {
    for (const request of [
      failed('https://example.com/api/list', 'fetch', 'HTTP 500'),
      failed('https://example.com/app.js', 'script', 'net::ERR_ABORTED'),
      failed('https://notgoogle-analytics.com/app.js', 'script', 'HTTP 404'),
    ]) {
      const result = await judge([beacon, request]);
      expect(result.status, request.url).toBe('fail');
      expect(result.message).toContain(request.url);
    }
  });
});

describe('eeat-about-page', () => {
  const judge = (href: string, text: string) => run('eeat-about-page', createTestContext(page(`<nav><a href="${href}">${text}</a></nav>`)));

  it('knows the about page of one person, by its text', async () => {
    for (const text of ['About me', 'Hakkımda', 'HAKKIMDA', 'Hakkında', 'Hakkımızda', 'Über mich', 'Qui suis-je ?', 'Sobre mí', 'Quién soy', 'Chi sono', 'Sobre mim', 'Quem sou', 'Over mij']) {
      expect((await judge('/x', text)).status, text).toBe('pass');
    }
  });

  it('knows it by its address', async () => {
    for (const href of ['/tr/hakkimda/', '/about-me', '/ueber-mich/', '/qui-suis-je', '/sobre-mi', '/chi-sono', '/over-mij']) {
      expect((await judge(href, 'Ada')).status, href).toBe('pass');
    }
  });

  it('still asks for one', async () => {
    expect((await judge('/blog/hakkimda-yazilar', 'Yazılar')).status).toBe('warn');
  });
});

describe('eeat-contact-page', () => {
  it('reads an e-mail address Cloudflare hid', async () => {
    const result = await run('eeat-contact-page', createTestContext(page('<a href="/cdn-cgi/l/email-protection#f1949c"><span class="__cf_email__" data-cfemail="f1949c">[email&#160;protected]</span></a>')));
    expect(result.details).toMatchObject({ contactMethods: ['email'] });
  });
});

describe('content-article-links', () => {
  const article = (links: number, log: number) =>
    createTestContext(
      page(
        `<main><article><h1>Post</h1><p>${'word '.repeat(1000)}</p>${'<p>See <a href="/other">this</a></p>'.repeat(links)}<pre>${'line '.repeat(log)}</pre></article></main>`,
        '<script type="application/ld+json">{"@type":"BlogPosting","headline":"Post"}</script>'
      ),
      { url: 'https://example.com/blog/post' }
    );

  it('does not ask a long log for links', async () => {
    const result = await run('content-article-links', article(10, 50_000));
    expect(result.status).toBe('pass');
    expect(result.details).toMatchObject({ codeWords: 50_000 });
  });

  it('still asks the text for them', async () => {
    const result = await run('content-article-links', article(1, 50_000));
    expect(result.status).toBe('warn');
    expect(result.message).toContain('too low');
  });
});

describe('titles and descriptions of language versions', () => {
  const head = (alternates: string) => `<meta name="description" content="Notes on software">${alternates}`;
  const link = (lang: string, path: string) => `<link rel="alternate" hreflang="${lang}" href="https://example.com${path}">`;

  it('compares a page with others, not with its own versions', async () => {
    const { contexts, site } = await createTestSite([
      { url: 'https://example.com/', html: page('', head(link('tr', '/tr/'))) },
      { url: 'https://example.com/tr/', html: page('', head('')) },
    ]);
    for (const context of contexts.values()) {
      for (const id of ['core-title-unique', 'content-duplicate-description']) {
        expect((await run(id, { ...context, site })).status, `${id} ${context.url}`).toBe('pass');
      }
    }
  });

  it('still reports a third page with the same words', async () => {
    const { contexts, site } = await createTestSite([
      { url: 'https://example.com/', html: page('', head(link('tr', '/tr/'))) },
      { url: 'https://example.com/tr/', html: page('', head('')) },
      { url: 'https://example.com/copy', html: page('', head('')) },
    ]);
    for (const id of ['core-title-unique', 'content-duplicate-description']) {
      const result = await run(id, { ...contexts.get('https://example.com/')!, site });
      expect(result.status).toBe('warn');
      expect(result.details).toMatchObject({ duplicateUrls: ['https://example.com/copy'] });
    }
  });
});

describe('schema-article', () => {
  const stub = (path: string) => ({ '@type': 'BlogPosting', headline: 'Other', url: `https://example.com${path}` });
  const own = { '@type': 'BlogPosting', '@id': 'https://example.com/blog/post/#article', headline: 'Post', author: { '@type': 'Person', name: 'Ada' }, datePublished: '2026-01-01', dateModified: '2026-01-02', image: '/a.png' };
  const judge = (data: unknown) =>
    run('schema-article', createTestContext(page('', `<script type="application/ld+json">${JSON.stringify(data)}</script>`), { url: 'https://example.com/blog/post/' }));

  it('does not ask the entries of a list for their dates', async () => {
    const result = await judge({ '@type': 'ItemList', itemListElement: [{ '@type': 'ListItem', item: stub('/blog/a') }, { '@type': 'ListItem', item: stub('/blog/b') }] });
    expect(result.status).toBe('pass');
    expect(result.details).toMatchObject({ articlesFound: 0, articlesNamed: 2 });
  });

  it('judges the article of the page and not the translation it names', async () => {
    const result = await judge({ ...own, workTranslation: { '@type': 'BlogPosting', '@id': 'https://example.com/tr/blog/post/#article' } });
    expect(result.status).toBe('pass');
    expect(result.details).toMatchObject({ articlesFound: 1 });
  });

  it('still reports the page’s own article, nested or not', async () => {
    expect((await judge(stub('/blog/post'))).status).toBe('warn');
    expect((await judge({ '@type': 'WebPage', mainEntity: { '@type': 'BlogPosting', headline: 'Post' } })).status).toBe('warn');
    expect((await judge({ '@type': 'WebPage', hasPart: stub('/blog/post') })).status).toBe('warn');
  });
});

describe('a11y-button-name', () => {
  const served = page('<button class="toggle"><svg></svg></button>');
  const judge = (rendered?: string) => run('a11y-button-name', createTestContext(served, rendered ? { rendered$: cheerio.load(rendered) } : {}));

  it('hears the name a script gave the button', async () => {
    expect((await judge(page('<button class="toggle" aria-label="Close the menu"><svg></svg></button>'))).status).toBe('pass');
  });

  it('still reports a button that stays without one, or that no render has shown', async () => {
    expect((await judge(served)).status).toBe('warn');
    expect((await judge()).status).toBe('warn');
  });
});
