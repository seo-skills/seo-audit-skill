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

  it('does not take a video the player stopped downloading for a failure', async () => {
    const video = 'https://example.com/intro.webm';
    expect((await judge([failed(video, 'media', 'net::ERR_ABORTED')])).status).toBe('pass');
    expect((await judge([failed(video, 'media', 'HTTP 404')])).status).toBe('warn');
  });

  it('warns about a tracker that did not load, and does not fail the page', async () => {
    expect((await judge([failed('https://www.googletagmanager.com/gtag/js?id=G-1', 'script', 'net::ERR_NAME_NOT_RESOLVED')])).status).toBe('warn');
    expect((await judge([failed('https://o1.ingest.us.sentry.io/api/1/envelope/', 'fetch', 'net::ERR_CERT_AUTHORITY_INVALID')])).status).toBe('warn');
  });

  it("knows Google Analytics' own request when the site passes it on", async () => {
    const refused = (url: string) => judge([{ ...failed(url, 'fetch', 'HTTP 403'), statusCode: 403 }]);
    expect((await refused('https://example.com/metrics/g/collect?v=2&tid=G-ABC123')).status).toBe('warn');
    expect((await refused('https://example.com/g/collect?list=G-ABC123')).status).toBe('fail');
  });

  it('does not take the answer that nobody is signed in for a failure, and lists it apart', async () => {
    const status = (url: string, code: number, type = 'fetch') => ({ ...failed(url, type, `HTTP ${code}`), statusCode: code });
    const asks = ['https://example.com/api/app/me', 'https://api.example.com/v1/session', 'https://example.com/api/currentUser', 'https://example.com/auth/user/?fields=name'];
    const result = await judge(asks.map((url) => status(url, 401)), asks.length);
    expect(result).toMatchObject({ status: 'pass', details: { failedCount: 0, signedOutCount: 4 } });
    expect(result.message).toContain('4 requests asked whether a visitor is signed in and were told no (HTTP 401)');
    for (const real of [
      status('https://example.com/api/products', 401), // content behind a sign-in
      status('https://example.com/api/users/12', 401),
      status('https://example.com/api/readme', 401),
      status('https://example.com/api/app/me', 403), // refused whoever asks
      status('https://example.com/api/app/me', 500),
      status('https://accounts.other.net/me', 401), // not the site's own
      status('https://example.com/me', 401, 'script'),
    ]) {
      expect((await judge([status(asks[0]!, 401), real])).status, real.url).toBe('fail');
    }
  });

  it("warns about another site's measuring script the page's own policy refused, and fails any other", async () => {
    const tag = 'https://cdn.siteanalytics.net/replay.js';
    const refused = await judge([failed(tag, 'script', 'csp')]);
    expect(refused).toMatchObject({ status: 'warn', details: { failures: [`script csp: ${tag}`], indexingCriticalCount: 0 } });
    expect(String(refused.details?.impact)).toContain('Content-Security-Policy');
    expect((await judge([failed('https://cdn.other.net/library.js', 'script', 'csp')])).status).toBe('fail');
    expect((await judge([failed('https://analytics.example.com/charts.js', 'script', 'csp')])).status).toBe('fail');
    expect((await judge([failed(tag, 'script', 'net::ERR_NAME_NOT_RESOLVED')])).status).toBe('fail');
  });

  it('does not hold the site to requests that are not its own, and lists them apart', async () => {
    const status = (url: string, type: string, statusCode: number) => ({ ...failed(url, type, `HTTP ${statusCode}`), statusCode });
    const others = [
      failed('chrome-extension://invalid/', 'fetch', 'net::ERR_FAILED'),
      status('https://example.com/cdn-cgi/rum?', 'xhr', 404),
      status('https://reviews.example.net/event', 'ping', 418),
      status('https://challenges.cloudflare.com/cdn-cgi/challenge-platform/h/b/pat/9f/1/abc', 'fetch', 401),
      failed('https://probe.challenges.cloudflare.com/cdn-cgi/challenge-platform/h/g/i/9f/x', 'fetch', 'net::ERR_NAME_NOT_RESOLVED'),
    ];
    expect(await judge(others, 60)).toMatchObject({ status: 'pass', details: { failedCount: 0, notTheSitesCount: 5 } });
    // The widget itself, and the site's own answers, are another matter
    for (const request of [
      status('https://challenges.cloudflare.com/turnstile/v0/api.js', 'script', 404),
      status('https://challenges.cloudflare.com/cdn-cgi/challenge-platform/h/b/pat/9f/1/abc', 'fetch', 500),
      status('https://example.com/api/inquiry', 'fetch', 503),
      status('https://example.com/api/pat/1', 'fetch', 401),
    ]) expect((await judge([...others, request])).status, request.url).toBe('fail');
  });

  it("warns about a font provider's stylesheet as it does about a font, and fails for the site's own", async () => {
    const css = (url: string) => judge([failed(url, 'stylesheet', 'HTTP 400')]);
    expect((await css('https://fonts.googleapis.com/css2?family=System-ui')).status).toBe('warn');
    expect((await css('https://example.com/fonts.googleapis.com/a.css')).status).toBe('fail');
  });

  it('counts a file called off apart only when it loaded later or its frame was replaced', async () => {
    const frame = failed('https://video.example.net/embed/1', 'document', 'net::ERR_ABORTED');
    expect((await judge([frame])).status).toBe('fail');
    expect((await judge([{ ...frame, cancelled: 'loaded-later' }])).status).toBe('pass');
    expect((await judge([{ ...frame, cancelled: 'replaced' }])).details).toMatchObject({ failedCount: 0, cancelledCount: 1 });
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

describe('js-console-errors', () => {
  const judge = (text: string, sourceUrl: string) =>
    run('js-console-errors', createTestContext(page(''), { renderDiagnostics: { pageErrors: [], failedRequests: [], consoleMessages: [{ level: 'error', text, sourceUrl }] } }));

  it("skips the test lines of Cloudflare's challenge script, and nothing else it or the page says", async () => {
    const challenge = 'https://challenges.cloudflare.com/cdn-cgi/challenge-platform/h/b/turnstile/f/x';
    expect((await judge('%c%d font-size:0;color:transparent NaN', challenge)).status).toBe('pass');
    expect((await judge('[Cloudflare Turnstile] Error: 110200.', challenge)).status).toBe('warn');
    expect((await judge('%cCould not load the cart color:red', 'https://example.com/app.js')).status).toBe('warn');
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

  const methods = async (body: string) => (await run('eeat-contact-page', createTestContext(page(body)))).details?.contactMethods;

  it('takes no price, timestamp or byte count for a phone number', async () => {
    for (const text of ['It costs $0.0000133334 per GB-second', 'iat: 1794558157, exp: 1797150157', 'v26.13.0 3221225472 1632', '[184208.986950] node invoked', '12/Nov/2026:21:32:17 +0000 10.91.0.100 TCP_MISS/200', '"cost_per_call": 0.000310774716']) {
      expect(await methods(`<p>${text}</p>`), text).toEqual([]);
    }
  });

  it('still reads a phone number', async () => {
    for (const text of ['Call us: 555-123-4567.', '(555) 123-4567', '(555)123-4567', '+1 555 123 4567', '1-800-555-1234', '0212 555 1234', '+902125551234', '+90 (212) 555 12 34', '+44 20 7946 0958', 'Phone: 5551234567', '555.123.4567']) {
      expect(await methods(`<p>${text}</p>`), text).toEqual(['phone (visible)']);
    }
  });

  it('takes no chat log or prompt for a live chat or a contact form', async () => {
    expect(await methods('<section class="chat"><p class="chat-role">Me</p><svg><rect class="wt-chat"/></svg><form class="composer"><textarea id="chat-input"></textarea></form></section>')).toEqual([]);
    expect(await methods('<form><input name="name"><textarea name="message"></textarea></form><button class="chat-launcher">Chat</button>')).toEqual(['contact form', 'live chat']);
    expect(await methods('<div class="livechat"></div>')).toEqual(['live chat']);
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

describe('the organizations a person belongs to', () => {
  const home = (graph: unknown[]) => createTestContext(page('', `<script type="application/ld+json">${JSON.stringify({ '@graph': graph })}</script>`));
  const person = { '@type': 'Person', '@id': 'https://example.com/#me', name: 'Ada', worksFor: { '@type': 'Organization', name: 'Acme' }, alumniOf: { '@type': 'CollegeOrUniversity', name: 'A University' } };

  it('are not the site’s own, so the homepage lacks no logo and no @id', async () => {
    expect((await run('schema-organization', home([person]))).status).toBe('pass');
    expect((await run('schema-entity-id', home([person]))).status).toBe('pass');
  });

  it('do not hide the site’s own organization', async () => {
    const graph = [person, { '@type': 'WebSite', '@id': 'https://example.com/#site', publisher: { '@type': 'Organization', name: 'Shop', url: 'https://example.com/' } }];
    const organization = await run('schema-organization', home(graph));
    expect(organization.status).toBe('warn');
    expect(organization.message).toContain('no logo');
    expect((await run('schema-entity-id', home(graph))).details).toMatchObject({ missing: ['Organization'] });
  });
});

describe('social-profiles', () => {
  const links = (publisher: unknown) =>
    createTestContext(page('', `<script type="application/ld+json">${JSON.stringify({
      '@graph': [
        { '@type': 'Person', '@id': '#ada', sameAs: ['https://github.com/ada', 'https://medium.com/@ada', 'https://www.linkedin.com/in/ada/'] },
        { '@type': 'WebSite', publisher },
      ],
    })}</script>`));

  it('counts the profiles of the person who publishes the site', async () => {
    expect((await run('social-profiles', links({ '@id': '#ada' }))).details).toMatchObject({ profileCount: 3 });
  });

  it('does not count those of a post’s author', async () => {
    expect((await run('social-profiles', links({ '@id': '#shop' }))).details).toMatchObject({ profileCount: 0 });
  });
});

describe('legal-cookie-consent', () => {
  const tracker = '<script src="https://www.googletagmanager.com/gtag/js?id=G-1"></script>';
  const judge = (body: string) => {
    const html = page(`${tracker}${body}`);
    return run('legal-cookie-consent', createTestContext(html, { rendered$: cheerio.load(html) }));
  };

  it('takes no page about consent, and no sentence, for a banner', async () => {
    for (const body of [
      '<script>self.__next_f.push([1,"{\\"title\\":\\"GDPR Consent Form\\",\\"slug\\":\\"/templates/gdpr-consent-form\\"}"])</script>',
      '<script id="__NEXT_DATA__" type="application/json">{"title":"GDPR Consent Form"}</script>',
      '<a href="/a">records of the client\u2019s treatment history, preferences, and the results achieved, aid the stylist</a>',
      '<a href="/a">Email preferences</a>',
    ]) {
      expect((await judge(body)).status, body).toBe('warn');
    }
  });

  it('still finds a banner', async () => {
    for (const body of [
      '<script>self.__next_f.push([1,"5:I[123,[],\\"CookieConsent\\"]"])</script>',
      '<script>window.cookieconsent.initialise({})</script>',
      '<button>Manage your preferences</button>',
      '<button>Preferences</button>',
      '<button>Accept all cookies</button>',
    ]) {
      expect((await judge(body)).details, body).toMatchObject({ hasConsent: true });
    }
  });
});
