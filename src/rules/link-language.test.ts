import { describe, expect, it } from 'vitest';
import { createTestContext } from '../testing/test-context.js';
import { skipLinkRule } from './a11y/skip-link.js';
import { linkTextRule } from './a11y/link-text.js';
import { anchorTextRule } from './links/anchor-text.js';
import { isGenericAnchorText, isGenericLinkText } from './generic-link-text.js';

const nav = '<header><nav><a href="/">Home</a><a href="/a">Roses</a><a href="/b">Olives</a></nav></header>';
const words = 'Water the roses in the morning and leave the soil to dry. '.repeat(20);
const page = (first: string, rest = `${nav}<main id="icerik"><h1>Roses</h1><p>${words}</p></main><footer id="foot"><a href="/terms">Terms</a></footer>`) =>
  createTestContext(`<html><body>${first}${rest}</body></html>`);
const status = async (context: ReturnType<typeof page>) => (await skipLinkRule.run(context)).status;

describe('a11y-skip-link reads the place and the target, not the words', () => {
  it.each(['Skip to content', 'İçeriğe geç', 'İÇERİĞE GEÇ', 'Zum Inhalt springen', 'Aller au contenu', 'Siirry sisältöön', 'コンテンツへ'])(
    'passes a first link "%s" to <main>',
    async (text) => expect(await status(page(`<a href="#icerik">${text}</a>`))).toBe('pass')
  );

  it.each<[string, string, string?]>([
    ['the element around <main>', '<a href="#c">İçeriğe geç</a>', `${nav}<div id="c"><main><p>${words}</p></main></div>`],
    ['an empty anchor before <main>', '<a href="#c">İçeriğe geç</a>', `${nav}<a id="c" tabindex="-1"></a><main><p>${words}</p></main>`],
    ['the title at the start of <main>', '<a href="#c">İçeriğe geç</a>', `${nav}<main><h1 id="c">Gül</h1><p>${words}</p></main>`],
    ['the element with most of the text, without <main>', '<a href="#c">İçeriğe geç</a>', `${nav}<div id="c"><p>${words}</p></div>`],
    ['an id with a colon and escapes', '<a href="#i%C3%A7:1">İçeriğe geç</a>', `${nav}<main id="iç:1"><p>${words}</p></main>`],
    ['<main>, after a cookie notice', `${'<button>Çerez</button>'.repeat(6)}<a href="#c">İçeriğe geç</a>`, `${nav}<main id="c"><p>${words}</p></main>`],
  ])('passes a link to %s', async (_, first, rest) => expect(await status(page(first, rest))).toBe('pass'));

  it.each<[string, string, string?]>([
    ['no skip link', ''],
    ['a first link to #top', '<a href="#top">Top</a>'],
    ['#top on the body', '<a href="#top">Top</a>', `${nav}<div id="x"></div><main><p>${words}</p></main>`],
    ['# alone', '<a href="#">İçeriğe geç</a>'],
    ['a missing id', '<a href="#yok">İçeriğe geç</a>'],
    ['a missing id, in English', '<a href="#nope">Skip to content</a>'],
    ['the footer', '<a href="#foot">Contact</a>'],
    ['the footer, named as a skip link', '<a href="#foot">Skip to content</a>'],
    ['a wrapper that starts with the navigation', '<a href="#w">İçeriğe geç</a>', `<div id="w">${nav}<main><p>${words}</p></main></div>`],
    ['a section deep in <main>', '<a href="#s">Preise</a>', `${nav}<main><p>${words}</p><section id="s">10 €</section></main>`],
    ['a link deep in the page', '', `${nav}<main id="m"><p>${words}</p>${'<a href="/x">Rose</a>'.repeat(12)}<a href="#m">İçeriğe geç</a></main>`],
    ['a deep link before <main>', '', `${nav}${'<a href="/x">Rose</a>'.repeat(12)}<a href="#m">Skip to content</a><main id="m"><p>${words}</p></main>`],
    ['a menu entry for a section', '', `<nav><a href="#about">About</a><a href="/b">B</a></nav><main><section id="about">${words}</section></main>`],
  ])('warns on %s', async (_, first, rest) => expect(await status(page(first, rest))).toBe('warn'));

  it('warns when the first link leads to an id on the body', async () => {
    const context = createTestContext(`<html><body id="top"><a href="#top">Top</a>${nav}<main><p>${words}</p></main></body></html>`);
    expect((await skipLinkRule.run(context)).status).toBe('warn');
  });
});

describe('generic link texts, one list for every rule', () => {
  const generic = [
    'click here', 'Read more', 'Read more...', 'here', 'Buraya tıklayın', 'BURAYA TIKLAYIN', 'Devamını oku', 'DEVAMINI OKU', 'devamini oku',
    'Hier klicken', 'HIER KLICKEN', 'Weiterlesen', 'Weiter\u00adlesen', 'Mehr erfahren', 'Lire la suite', 'Leer más', 'LEER MÁS', 'Leggi di più', 'Leia mais',
  ];
  it.each(generic)('"%s" is generic to a reader and to a search engine', (text) => {
    expect(isGenericLinkText(text)).toBe(true);
    expect(isGenericAnchorText(text)).toBe(true);
  });

  it.each([
    'Weiterlesen: Rosen im Winter schneiden', 'Gül bakımının devamını oku', 'Buraya tıklayın ve kataloğu indirin', 'Click here for the 2026 catalogue',
    'Git', 'Plus', 'Leer', 'Straße', 'İletişim', 'Rosen',
  ])('"%s" is not', (text) => {
    expect(isGenericLinkText(text)).toBe(false);
    expect(isGenericAnchorText(text)).toBe(false);
  });

  it('keeps a page called "Download" and a link called "Website" to the rule they mean something to', () => {
    expect([isGenericLinkText('Download'), isGenericAnchorText('Download')]).toEqual([true, false]);
    expect([isGenericLinkText('Website'), isGenericAnchorText('Website')]).toEqual([false, true]);
  });

  it.each(['click here', 'Buraya tıklayın', 'Devamını oku', 'Hier klicken', 'Weiterlesen'])('both rules report "%s", one scores it', async (text) => {
    const context = createTestContext(`<html><body><a href="/roses">${text}</a></body></html>`, { links: [{ href: 'https://example.com/roses', text, isInternal: true, isNoFollow: false }] });
    expect((await linkTextRule.run(context)).status).toBe('warn');
    expect(await anchorTextRule.run(context)).toMatchObject({ status: 'not-measured', details: { countedUnder: 'a11y-link-text' } });
  });
});
