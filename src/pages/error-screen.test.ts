import { describe, expect, it } from 'vitest';
import { createTestContext } from '../testing/test-context.js';
import { socialProfilesRule } from '../rules/social/social-profiles.js';
import { soft404Rule } from '../rules/technical/soft-404.js';
import { slugKeywordsRule } from '../rules/url/slug-keywords.js';
import { descriptionPresentRule } from '../rules/core/description-present.js';
import { h1PresentRule } from '../rules/core/h1-present.js';
import { contentStructureRule } from '../rules/geo/content-structure.js';
import { ogDescriptionRule } from '../rules/social/og-description.js';
import { ogImageRule } from '../rules/social/og-image.js';
import { ogTitleRule } from '../rules/social/og-title.js';
import { ogUrlRule } from '../rules/social/og-url.js';
import { twitterCardRule } from '../rules/social/twitter-card.js';
import { serverErrorHeading, showsErrorPage } from './error-screen.js';

const ASK_FOR_CONTENT = [slugKeywordsRule, socialProfilesRule, descriptionPresentRule, h1PresentRule, contentStructureRule, ogTitleRule, ogDescriptionRule, ogImageRule, ogUrlRule, twitterCardRule];

const page = (title: string, h1: string, words: number, over: { url?: string; statusCode?: number; head?: string } = {}) =>
  createTestContext(`<html><head><title>${title}</title>${over.head ?? ''}</head><body>${h1 && `<h1>${h1}</h1>`}<p>${'word '.repeat(words)}</p></body></html>`, {
    url: over.url ?? 'https://shop.test/500',
    statusCode: over.statusCode ?? 200,
  });

describe('serverErrorHeading', () => {
  it.each(['Sunucu Hatası - Shop', 'SUNUCU HATASI', '500 - Internal Server Error', 'HTTP Error 503. Service Unavailable', 'Temporary Server Error (503)', '502 Bad Gateway', 'Error 500', "Server Error in '/' Application.", 'Interner Serverfehler | Laden', 'Erreur interne du serveur', 'Error interno del servidor', 'Interne serverfout'])('reads %s', (title) => {
    expect(serverErrorHeading(title)).not.toBeNull();
  });

  it.each(['500', 'Lamp 500 | Shop', 'What is a 500 Internal Server Error?', 'Server error handling', 'Sunucu Hatası Nasıl Çözülür', 'Customer Service'])('leaves %s', (title) => {
    expect(serverErrorHeading(title)).toBeNull();
  });
});

describe('showsErrorPage', () => {
  it('takes the headings at their word on a page of a menu and little else', () => {
    expect(showsErrorPage(page('404 | Shop', '', 109))).toBe('404');
    expect(showsErrorPage(page('Sayfa Bulunamadı | Shop', 'Sayfa bulunamadı', 300))).toBe('sayfa bulunamadı');
    expect(showsErrorPage(page('Sunucu Hatası - Shop', 'Sunucu Hatası', 301))).toBe('sunucu hatası');
    expect(showsErrorPage(page('Page Not Found', 'Oops', 40))).toBe('page not found');
  });

  it.each([
    ['a long page', page('404 | Shop', '404', 700)],
    ['a page about the error', page('500 Internal Server Error | Host', 'What is a 500 Internal Server Error?', 370)],
    ['a help page headed by its name', page('404 Not Found', '404 Not Found', 300, { url: 'https://host.test/help/errors/404-not-found' })],
    ['an article', page('404 Not Found', '404 Not Found', 300, { head: '<script type="application/ld+json">{"@context":"https://schema.org","@type":"BlogPosting","headline":"404 Not Found"}</script>' })],
    ['a product', page('Lamp 500 | Shop', 'Lamp 500', 120)],
    ['an answer with the right status', page('404 | Shop', '404', 50, { statusCode: 404 })],
  ])('leaves %s', (_, context) => {
    expect(showsErrorPage(context)).toBeNull();
  });
});

describe('an error page that answers 200', () => {
  it.each([['404 | Shop', '404'], ['Sunucu Hatası - Shop', 'Sunucu Hatası']])('%s is reported once, by technical-soft-404', async (title, h1) => {
    const context = page(title, h1, 150);
    expect((await soft404Rule.run(context)).status).toBe('fail');
    for (const rule of ASK_FOR_CONTENT) expect(await rule.run(context), rule.id).toMatchObject({ status: 'not-measured', reason: 'not-applicable', message: expect.stringContaining('technical-soft-404 reports') });
  });

  it('a server error is told to answer 5xx, not 404', async () => {
    const { message, details } = await soft404Rule.run(page('Sunucu Hatası - Shop', 'Sunucu Hatası', 301));
    expect(message).toContain('shows a server error');
    expect(details?.fix).toContain('5xx');
  });

  it('the rules still judge every other page', async () => {
    const context = page('What is a 500 error?', 'What is a 500 error?', 150);
    expect((await soft404Rule.run(context)).status).toBe('pass');
    expect((await slugKeywordsRule.run(context)).status).toBe('fail');
    expect((await socialProfilesRule.run(context)).status).toBe('warn');
    for (const rule of [descriptionPresentRule, ogTitleRule, twitterCardRule]) expect((await rule.run(context)).status, rule.id).toBe('fail');
  });
});
