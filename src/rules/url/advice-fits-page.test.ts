/** What a URL rule advises must be something the page does not do already */
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { internalSearchRule } from './internal-search.js';
import { spacesRule } from './spaces.js';
import { isTrackingParam, trackingParamsRule } from './tracking-params.js';
import { underscoresRule } from './underscores.js';

const page = (path: string, { canonical, robots }: { canonical?: string; robots?: string } = {}) =>
  createTestContext(
    `<html><head>${canonical ? `<link rel="canonical" href="${canonical}">` : ''}${robots ? `<meta name="robots" content="${robots}">` : ''}</head><body></body></html>`,
    { url: `https://shop.test${path}` }
  );

describe('url-tracking-params', () => {
  it('asks for clean links, not a canonical, when the canonical is clean', async () => {
    const result = await trackingParamsRule.run(page('/a?ref=home', { canonical: '/a' }));
    expect(result.status).toBe('warn');
    expect(result.details?.fix).toBe('The canonical already names a URL without tracking parameters (https://shop.test/a); drop the parameters from your own links to this page');
  });

  it('asks for a canonical when there is none, or it has the parameters too', async () => {
    for (const canonical of [undefined, '/a?ref=home']) {
      expect((await trackingParamsRule.run(page('/a?ref=home', { canonical }))).details?.fix).toContain('Use canonical tags');
    }
  });

  it('asks for no canonical on a noindex page', async () => {
    const result = await trackingParamsRule.run(page('/a?ref=home', { robots: 'noindex' }));
    expect(result.status).toBe('warn');
    expect(result.details?.fix).toContain('The page is noindex');
  });

  it('knows a parameter whose usual spelling has capitals', async () => {
    expect((await trackingParamsRule.run(page('/a?hsCtaTracking=1'))).message).toContain('hsCtaTracking');
    expect(isTrackingParam('hsCtaTracking')).toBe(true);
  });
});

describe('url-internal-search', () => {
  it('passes a noindex page', async () => {
    for (const path of ['/list?search=shoes', '/search?q=shoes', '/search?page=2']) {
      expect([path, (await internalSearchRule.run(page(path, { robots: 'noindex' }))).status]).toEqual([path, 'pass']);
    }
  });

  it('does not ask for noindex when the canonical names the plain list', async () => {
    const result = await internalSearchRule.run(page('/list?search=shoes', { canonical: '/list' }));
    expect(result.status).toBe('warn');
    expect(result.message).toBe('URL may be an internal search page (param: search=shoes)');
    expect(result.details?.fix).toContain('(https://shop.test/list): keep it, add no noindex');
  });

  it('asks for noindex without a canonical, or with one that is a search page', async () => {
    for (const canonical of [undefined, '/list?search=shoes']) {
      const result = await internalSearchRule.run(page('/list?search=shoes', { canonical }));
      expect([result.status, result.details?.fix]).toEqual(['warn', 'Add noindex directive to prevent search result pages from being indexed']);
    }
    expect((await internalSearchRule.run(page('/search?page=2'))).message).toBe('URL path suggests a search results page: /search');
  });
});

describe('url-spaces', () => {
  it('passes a space in the query string when the canonical has none', async () => {
    expect((await spacesRule.run(page('/tr?kw=blue%20shoes', { canonical: '/tr' }))).status).toBe('pass');
  });

  it('says a space is in the query string, and suggests no path', async () => {
    for (const canonical of [undefined, '/tr?kw=blue%20shoes']) {
      const result = await spacesRule.run(page('/tr?kw=blue%20shoes', { canonical }));
      expect([result.status, result.message]).toEqual(['fail', 'URL contains spaces in its query string, not in its path']);
      expect(result.details?.fix).not.toContain('Replace spaces with hyphens');
    }
  });

  it('still fails a space in the path, whatever the canonical', async () => {
    const result = await spacesRule.run(page('/blue%20shoes?kw=a%20b', { canonical: '/blue-shoes' }));
    expect([result.status, result.details?.fix]).toEqual(['fail', 'Replace spaces with hyphens: /blue-shoes']);
  });
});

describe('url-underscores', () => {
  it('passes an underscore that joins no words', async () => {
    for (const path of ['/_not-found', '/docs/_/', '/draft_']) expect([path, (await underscoresRule.run(page(path))).status]).toEqual([path, 'pass']);
  });

  it('counts and replaces only those between words', async () => {
    const result = await underscoresRule.run(page('/_drafts/my_first__page'));
    expect(result.status).toBe('warn');
    expect(result.details).toMatchObject({ underscoreCount: 3, fix: 'Replace underscores with hyphens: /_drafts/my-first--page' });
  });
});
