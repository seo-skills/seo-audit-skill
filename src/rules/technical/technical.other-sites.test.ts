import * as cheerio from 'cheerio';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AuditContext } from '../../types.js';
import { UrlService } from '../../net/url-service.js';
import { createTestContext } from '../../testing/test-context.js';
import '../loader.js';
import { getRuleById } from '../registry.js';

/**
 * Answers from sites the rules were not written against (angular.dev,
 * webtekno.com, quotes.toscrape.com, scrapeme.live), shortened, each beside
 * the closest real fault.
 */
afterEach(() => vi.unstubAllGlobals());

/** Answers by URL; anything else is a 404 */
function serve(routes: Record<string, { status?: number; body?: string; type?: string }>): void {
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
    const route = routes[String(input)];
    return new Response(route?.body ?? '', { status: route?.status ?? (route ? 200 : 404), headers: { 'content-type': route?.type ?? 'text/plain' } });
  }));
}

const run = async (rule: string, extra: Partial<AuditContext> = {}, html = '<html></html>') =>
  getRuleById(rule)!.run(createTestContext(html, { url: 'https://example.com/', ...extra }));

describe('a robots.txt that is the app shell', () => {
  const robots = (body: string) => serve({ 'https://example.com/robots.txt': { body, type: 'text/html' } });

  it('is reported once, as no robots.txt', async () => {
    robots('<!DOCTYPE html><html lang="en" class="docs"><head><title>Angular</title></head><body><adev-root></adev-root></body></html>');
    const exists = await run('technical-robots-txt-exists');
    expect(exists.status).toBe('fail');
    expect(exists.message).toContain('HTML page');
    expect(await run('technical-robots-txt-valid')).toMatchObject({ status: 'not-measured', reason: 'not-applicable' });
  });

  it('is not a robots.txt with the wrong content type, nor one with no User-agent', async () => {
    robots('User-agent: *\nDisallow: /admin');
    expect((await run('technical-robots-txt-exists')).status).toBe('pass');
    expect((await run('technical-robots-txt-valid')).status).toBe('pass');
    robots('Disallow: /admin');
    expect((await run('technical-robots-txt-valid')).status).toBe('fail');
  });
});

describe('technical-robots-txt-valid', () => {
  it('knows the published AI directives and still finds a misspelt one', async () => {
    const text = 'User-Agent: *\nContent-Signal: search=yes,ai-train=no\nAllow: /\nLicense: https://example.com/license.xml';
    serve({ 'https://example.com/robots.txt': { body: text } });
    expect((await run('technical-robots-txt-valid')).status).toBe('pass');
    serve({ 'https://example.com/robots.txt': { body: `${text}\nDissallow: /admin` } });
    expect(await run('technical-robots-txt-valid')).toMatchObject({ status: 'warn', details: { issues: [expect.stringContaining('dissallow')] } });
  });
});

describe('technical-robots-txt-valid on a file without rules', () => {
  it.each([
    ['', 'is empty'],
    ['\uFEFF \r\n\n', 'is empty'],
    ['# nothing here\n\n  # yet', 'holds only comments'],
  ])('passes %j and says so', async (body, words) => {
    serve({ 'https://example.com/robots.txt': { body } });
    const result = await run('technical-robots-txt-valid');
    expect(result).toMatchObject({ status: 'pass', details: { empty: true } });
    expect(result.message).toContain(words);
  });
});

describe('technical-404-page', () => {
  /** Every address but the start page redirects to `target`, which answers 200 */
  const probe = async (target: (asked: string) => string) => {
    const urls = new UrlService({ siteUrl: 'https://example.com/' });
    const get = async (url: string) => ({ url, status: 200, headers: {}, contentType: 'text/html', contentLength: null, finalUrl: target(url), verdict: 'ok', bytes: new Uint8Array(0) });
    Object.assign(urls, { get });
    return run('technical-404-page', { urls });
  };

  it('names the page a missing address is sent to, without the part that is new in every run', async () => {
    const result = await probe((asked) => `https://example.com/signin?back=${encodeURIComponent(asked)}`);
    expect(result).toMatchObject({ status: 'fail', message: expect.stringContaining('redirects to https://example.com/signin, which answers 200') });
    expect(result.details?.finalUrl).toContain('/signin?back=');
    expect((await probe((asked) => asked.replace('.com/', '.com/en/'))).message).toContain('redirects to another address');
    expect((await probe((asked) => asked)).message).toBe('Non-existent page returned 200 instead of 404 (soft 404 issue)');
  });
});

describe('technical-sitemap-valid', () => {
  it('leaves a site without a sitemap to technical-sitemap-exists', async () => {
    serve({});
    expect(await run('technical-sitemap-valid')).toMatchObject({ status: 'not-measured', reason: 'not-applicable' });
    expect(['warn', 'fail']).toContain((await run('technical-sitemap-exists')).status);
  });

  it('still finds a broken one', async () => {
    serve({ 'https://example.com/sitemap.xml': { body: '<?xml version="1.0"?><pages></pages>', type: 'application/xml' } });
    expect((await run('technical-sitemap-valid')).status).toBe('fail');
  });
});

describe('technical-www-redirect', () => {
  it('asks no www. of a subdomain', async () => {
    serve({ 'https://quotes.example.com/': { type: 'text/html' } });
    expect((await run('technical-www-redirect', { url: 'https://quotes.example.com/' })).status).toBe('pass');
  });

  it('still warns when www. of the domain itself is an error', async () => {
    serve({ 'https://example.com/': { type: 'text/html' } });
    expect((await run('technical-www-redirect')).status).toBe('warn');
  });

  it('still fails a subdomain that serves the site twice', async () => {
    serve({ 'https://quotes.example.com/': { type: 'text/html' }, 'https://www.quotes.example.com/': { type: 'text/html' } });
    expect((await run('technical-www-redirect', { url: 'https://quotes.example.com/' })).status).toBe('fail');
  });
});

describe('a Google tag the page\'s own script adds', () => {
  const tag = (id: string) => `<script async src="https://www.googletagmanager.com/gtag/js?id=${id}"></script>`;
  const rendered = (html: string) => ({ renderedHtml: html, rendered$: cheerio.load(html) });

  it('is seen in the rendered page', async () => {
    const page = rendered(tag('G-XB6NEVW32B'));
    expect((await run('technical-duplicate-ga', page)).message).toContain('G-XB6NEVW32B');
    expect(await run('technical-consent-mode', page)).toMatchObject({ status: 'not-measured', reason: 'could-not-verify' });
    expect((await run('technical-consent-mode', rendered(`${tag('G-XB6NEVW32B')}<script>gtag('consent','default',{})</script>`))).status).toBe('pass');
  });

  it('leaves a served tag without consent, two properties and two containers found', async () => {
    expect((await run('technical-consent-mode', rendered(tag('G-XB6NEVW32B')), tag('G-XB6NEVW32B'))).status).toBe('warn');
    expect((await run('technical-duplicate-ga', rendered(tag('G-XB6NEVW32B') + tag('G-AAAAAAAAA1')))).status).toBe('warn');
    const gtm = (id: string) => `<script src="https://www.googletagmanager.com/gtm.js?id=${id}"></script>`;
    expect((await run('technical-duplicate-gtm', rendered(gtm('GTM-ABC1') + gtm('GTM-ABC2')))).status).toBe('warn');
  });
});
