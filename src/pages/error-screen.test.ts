import { runRules } from '../testing/run-rules.js';
import { ownAdvice } from '../reporters/own-advice.js';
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
import { showsErrorPage, shownServerError } from './error-screen.js';

const ASK_FOR_CONTENT = [slugKeywordsRule, socialProfilesRule, descriptionPresentRule, h1PresentRule, contentStructureRule, ogTitleRule, ogDescriptionRule, ogImageRule, ogUrlRule, twitterCardRule];

/** A page of a menu of `words` words, with `text` as its content */
const page = (title: string, h1: string, words: number, over: { url?: string; statusCode?: number; head?: string; text?: string } = {}) =>
  createTestContext(`<html><head><title>${title}</title>${over.head ?? ''}</head><body>${h1 && `<h1>${h1}</h1>`}<p>${over.text ?? ''}</p><ul><li>${'word '.repeat(words)}</li></ul></body></html>`, {
    url: over.url ?? 'https://shop.test/a/b',
    statusCode: over.statusCode ?? 200,
  });
const SORRY = 'Lütfen daha sonra tekrar deneyiniz.';

describe('shownServerError', () => {
  it.each([
    'Sunucu Hatası - Shop', 'SUNUCU HATASI', '500 - Internal Server Error', 'HTTP Error 503. Service Unavailable', 'Temporary Server Error (503)', '502 Bad Gateway', 'Error 500', "Server Error in '/' Application.",
    'Error: Internal Server Error', 'Interner Serverfehler | Laden', 'Erreur interne du serveur', 'Error interno del servidor', 'Interne serverfout',
  ])('reads %s', (title) => {
    expect(shownServerError(page(title, '', 20))).not.toBeNull();
  });

  const SUBJECTS = [
    '502 Bad Gateway: How to Fix It', '502 Bad Gateway - How to Fix It', 'Internal Server Error: Causes and Fixes', 'Service Unavailable: What It Means', 'Sunucu Hatası: Nedenleri ve Çözümü', 'Sunucu Hatası – Nedenleri',
    'Erreur serveur : que faire ?', 'What is a 500 Internal Server Error?', 'Server error handling', '500', 'Lamp 500 | Shop', 'Customer Service',
  ];
  it.each(SUBJECTS)('takes "%s" for a subject, whatever its length', async (title) => {
    for (const words of [40, 300]) {
      for (const h1 of [title, '', 'How to solve it']) {
        const context = page(title, h1, words, { text: SORRY });
        expect(showsErrorPage(context), `${words} ${h1}`).toBeNull();
        expect((await soft404Rule.run(context)).status, `${words} ${h1}`).toBe('pass');
      }
    }
  });

  it('reads the title where the H1 is the short name of the subject, and the H1 where the title is', () => {
    for (const words of [40, 300]) {
      expect(showsErrorPage(page('502 Bad Gateway: How to Fix It', '502 Bad Gateway', words, { text: SORRY })), `${words}`).toBeNull();
      expect(showsErrorPage(page('502 Bad Gateway | Shop', 'How to solve it', words, { text: SORRY })), `${words}`).toBeNull();
      expect(showsErrorPage(page('Sayfa Bulunamadı: Ne Yapmalı?', 'Sayfa Bulunamadı', words, { text: SORRY })), `${words}`).toBeNull();
    }
  });

  it('on a longer page takes the title, the H1 and a word to the visitor together', () => {
    expect(shownServerError(page('Sunucu Hatası - Shop', 'Sunucu Hatası', 301, { text: SORRY }))).toBe('sunucu hatası');
    expect(shownServerError(page('Temporary Server Error - ABC', 'Temporary Server Error (503)', 400, { text: "We're sorry, but we cannot provide the page you requested right now." }))).toBe('temporary server error');
    expect(shownServerError(page('Internal Server Error', 'Internal Server Error', 300, { text: 'A general answer of a server that failed.' }))).toBeNull();
    expect(shownServerError(page('Internal Server Error', 'Internal Server Error', 300, { text: 'An HTTP status. Please try again later is what most sites say.' }))).toBeNull();
    expect(shownServerError(page('Sunucu Hatası', '', 301, { text: SORRY }))).toBeNull();
    expect(shownServerError(page('Welcome', 'Sunucu Hatası', 301, { text: SORRY }))).toBeNull();
  });
});

describe('showsErrorPage', () => {
  it.each([
    ['a title and an H1 that agree', page('Sayfa Bulunamadı | Shop', 'Sayfa bulunamadı', 300)],
    ['the name of the site before or after a dash', page('Shop - Page Not Found', 'Page Not Found', 114)],
    ['the site as og:site_name has it', page('Page Not Found - Best Lamps', 'Page Not Found', 114, { head: '<meta property="og:site_name" content="Best Lamps">' })],
    ['no H1, and a description that says it', page('Page Not Found | Shop', '', 122, { head: '<meta name="description" content="The page you are looking for could not be found.">' })],
    ['a thin page with a joke for an H1', page('Seite nicht gefunden – Shop Online', 'Dieses Portal geht nirgendwo hin.', 45)],
    ['a bare number with a sentence under it', page('404 | Shop', '', 5, { text: 'Aradığınız sayfa bulunamadı! Lütfen adresi kontrol edin.' })],
    ['a bare name with a word to the visitor', page('Not Found | Shop', '', 30, { text: 'The page you are looking for may have been removed.' })],
    ['a number beside a sentence', page('404 No encontrado | Shop', 'Página no encontrada', 49)],
    ['the whole status line on next to nothing', page('お探しのページ | Shop', '404 not found', 10)],
  ])('knows %s', async (_, context) => {
    expect(showsErrorPage(context)).not.toBeNull();
    expect((await soft404Rule.run(context)).status).toBe('fail');
  });

  it.each([
    ['a video called 404', page('404 | Shop TV', '404', 108, { text: "Today we're searching the ever-elusive file that's not found." })],
    ['a short page on a film', page('Not Found | Shop', 'Not Found', 60, { text: 'A film of 2019. Its hero is not found until the end.' })],
    ['a product', page('404', '404', 40, { text: 'A lamp of steel.' })],
    ['a glossary entry headed by the name', page('404 Not Found', '404 Not Found', 300, { text: 'An HTTP status code: the page does not exist.' })],
    ['one that names the page', page('Page Not Found', 'Page Not Found', 300, { text: 'The HTTP answer for a page that does not exist.' })],
    ['a title alone on a longer page', page('Page Not Found | Shop', '', 122)],
    ['a title the H1 does not agree with', page('Page Not Found | Shop', 'Our lamps', 122, { text: 'Please try again later.', head: '<meta name="description" content="This page does not exist.">' })],
    ['a long page', page('Page not found | Shop', 'Page not found', 700)],
    ['a help page', page('Page not found', 'Page not found', 300, { url: 'https://host.test/help/errors/404-not-found' })],
    ['a short help page', page('Page not found', 'Page not found', 40, { url: 'https://host.test/help/errors/404-not-found' })],
    ['documentation', page('Page not found', 'Page not found', 40, { url: 'https://host.test/docs/errors/not-found' })],
    ['an entry of a blog', page('Page not found', 'Page not found', 300, { url: 'https://host.test/blog/page-not-found' })],
    ['an article', page('Page Not Found', 'Page Not Found', 300, { head: '<script type="application/ld+json">{"@context":"https://schema.org","@type":"BlogPosting","headline":"404 Not Found"}</script>' })],
    ['an answer with the right status', page('Page not found | Shop', 'Page not found', 50, { statusCode: 404 })],
  ])('leaves %s', async (_, context) => {
    expect(showsErrorPage(context)).toBeNull();
    expect(await slugKeywordsRule.run(context)).not.toMatchObject({ message: expect.stringContaining('technical-soft-404 reports') });
  });
});

describe('technical-soft-404 on an entry about the error', () => {
  const entry = (h1: string, text = 'The 404 not found error is an HTTP status code.') => page('404 Not Found – Shop', h1, 350, { text });

  it.each(['What is a 404 Not Found Error?', 'Was ist ein 404 Not Found Fehler?', "Qu'est-ce qu'une erreur 404 Non Trouvé ?", '404 Not Foundエラーとは？'])('passes %s', async (h1) => {
    expect((await soft404Rule.run(entry(h1))).status).toBe('pass');
  });

  it('still reports a page that asks something else, or explains nothing', async () => {
    expect((await soft404Rule.run(entry('404 - Are you lost?'))).status).toBe('fail');
    expect((await soft404Rule.run(entry('Sorry. Where did it go?'))).status).toBe('fail');
    expect((await soft404Rule.run(entry('Looking for a 404 page?', 'Go back to the shop.'))).status).toBe('fail');
    expect((await soft404Rule.run(entry('404 Not Found'))).status).toBe('fail');
  });
});

describe('an error page that answers 200', () => {
  it.each([['Sayfa Bulunamadı | Shop', 'Sayfa Bulunamadı'], ['Sunucu Hatası - Shop', 'Sunucu Hatası']])('%s is reported once, by technical-soft-404', async (title, h1) => {
    const context = page(title, h1, 150, { text: SORRY });
    expect((await soft404Rule.run(context)).status).toBe('fail');
    const results = await runRules(context, ASK_FOR_CONTENT.map(({ id }) => id));
    for (const { id } of ASK_FOR_CONTENT) expect(results[id], id).toMatchObject({ status: 'not-measured', reason: 'not-applicable', message: expect.stringContaining('technical-soft-404 reports') });
  });

  it('a server error is told to answer 5xx, not 404', async () => {
    const { message, details } = await soft404Rule.run(page('Sunucu Hatası - Shop', 'Sunucu Hatası', 301, { text: SORRY }));
    expect(message).toContain('shows a server error');
    // Every report prints this as the fix; the check's general text is about pages that do not exist
    expect(ownAdvice({ ruleId: 'technical-soft-404', details })).toContain('5xx');
  });

  it('the rules still judge every other page', async () => {
    const context = page('What is a 500 error?', 'What is a 500 error?', 150, { url: 'https://shop.test/500' });
    expect((await soft404Rule.run(context)).status).toBe('pass');
    expect((await slugKeywordsRule.run(context)).status).toBe('fail');
    expect((await socialProfilesRule.run(context)).status).toBe('warn');
    for (const rule of [descriptionPresentRule, ogTitleRule, twitterCardRule]) expect((await rule.run(context)).status, rule.id).toBe('fail');
  });
});
