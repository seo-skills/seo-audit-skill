import { describe, it, expect } from 'vitest';
import { soft404Rule, errorShapedHeading, errorShapedBody, localErrorHeading, titleSegments } from './soft-404.js';
import { createTestContext } from '../../testing/test-context.js';

function page(title: string, words: number, extra = '', h1 = '') {
  const text = Array.from({ length: words }, (_, i) => `word${i}`).join(' ');
  return `<html><head><title>${title}</title></head><body>${h1 ? `<h1>${h1}</h1>` : ''}<p>${text} ${extra}</p></body></html>`;
}

async function status(html: string, statusCode = 200) {
  const context = createTestContext(html);
  context.statusCode = statusCode;
  return (await soft404Rule.run(context)).status;
}

describe('soft-404 title segments', () => {
  it('splits on site-name separators, not inside words', () => {
    expect(titleSegments('404 - Page Not Found | Shop')).toEqual(['404', 'page not found', 'shop']);
    expect(titleSegments('404: This page could not be found.')).toEqual(['404', 'this page could not be found']);
    expect(titleSegments('E-commerce guide')).toEqual(['e-commerce guide']);
  });

  it('matches whole segments only', () => {
    expect(errorShapedHeading('Page not found | Shop')).toBe('page not found');
    expect(errorShapedHeading('Oops! That page can’t be found.')).toBe("oops! that page can't be found");
    expect(errorShapedHeading('Error Handling in Rust')).toBeNull();
    expect(errorShapedHeading('Terrorism Studies MA')).toBeNull();
    expect(errorShapedHeading('Book Room 404')).toBeNull();
    expect(errorShapedHeading('404 errors explained')).toBeNull();
  });

  it('matches body phrases on word boundaries only', () => {
    expect(errorShapedBody('This product is no longer available.')).toBe('no longer available');
    expect(errorShapedBody('The notfound handler')).toBeNull();
  });
});

describe('technical-soft-404', () => {
  it.each([
    ['Error Handling in Rust'],
    ['Terrorism Studies MA'],
    ['Book Room 404'],
  ])('passes the long page titled "%s"', async (title) => {
    expect(await status(page(title, 1800))).toBe('pass');
  });

  it.each([
    ['Page not found | Shop', 40],
    ['404 - Page Not Found | Shop', 40],
    ['Oops! That page can’t be found.', 30],
    ['404: This page could not be found.', 30],
  ])('fails the thin page titled "%s"', async (title, words) => {
    expect(await status(page(title, words))).toBe('fail');
  });

  it('fails an 80-word page whose text says the product is gone', async () => {
    expect(await status(page('Product', 80, 'This product is no longer available'))).toBe('fail');
  });

  it('passes a 400-word FAQ that says "not found" in passing', async () => {
    expect(await status(page('FAQ', 400, 'If your order is not found, contact us.'))).toBe('pass');
  });

  it('passes a 300-word article titled "How to fix 404 errors"', async () => {
    expect(await status(page('How to fix 404 errors', 300))).toBe('pass');
  });

  it('reads the H1 too', async () => {
    expect(await status(page('Shop', 40, '', 'Page not found'))).toBe('fail');
  });

  it('passes a real 404 and ignores other statuses', async () => {
    expect(await status(page('Page not found', 10), 404)).toBe('pass');
    expect(await status(page('Page not found', 10), 500)).toBe('pass');
  });
});

describe('technical-soft-404 in other languages', () => {
  const LANGUAGES: Array<[string, string, string, string[]]> = [
    ['Turkish', 'Sayfa bulunamadı', 'Aradığınız sayfa artık mevcut değil.', ['404 hatası nedir ve nasıl düzeltilir?', 'Sayfa bulunamadı: hatanın 7 nedeni', '404 Hatası: Nedenleri ve çözümü', '404 sayfası tasarımı örnekleri']],
    ['German', 'Seite nicht gefunden', 'Diese Seite existiert nicht mehr.', ['Fehler 404: Was tun?', '„Seite nicht gefunden“ beheben', 'Gute 404-Seiten gestalten']],
    ['French', 'Page introuvable', "Cette page n'existe plus.", ['Erreur 404 : que faire ?', 'Page introuvable : comment corriger', 'Créer une page 404']],
    ['Spanish', 'Página no encontrada', 'Esta página ya no está disponible.', ['Cómo corregir el error 404', 'Página no encontrada: causas y soluciones']],
    ['Italian', 'Pagina non trovata', 'La pagina non esiste più.', ['Errore 404: cosa significa', 'Come creare una pagina 404']],
    ['Portuguese', 'Página não encontrada', 'Esta página não está mais disponível.', ['Erro 404: o que é', 'Como corrigir a página não encontrada']],
    ['Dutch', 'Pagina niet gevonden', 'Deze pagina bestaat niet meer.', ['Fout 404: wat nu?', 'Een goede 404-pagina maken']],
  ];

  describe.each(LANGUAGES)('%s', (_, heading, body, articles) => {
    it('fails a thin page with that title, H1 or text', async () => {
      expect(await status(page(`${heading} | Shop`, 200))).toBe('fail');
      expect(await status(page(`404 - ${heading}`, 200))).toBe('fail');
      expect(await status(page('Shop', 200, '', `404 ${heading}!`))).toBe('fail');
      expect(await status(page('Shop', 20, body))).toBe('fail');
    });

    it('passes a long page, a real 404 and a page that says so in passing', async () => {
      expect(await status(page(heading, 1800))).toBe('pass');
      expect(await status(page(heading, 10), 404)).toBe('pass');
      expect(await status(page('Shop', 400, `${heading}. ${body}`))).toBe('pass');
    });

    it.each(articles.map((title) => [title]))('passes a short article titled %s', async (title) => {
      expect(await status(page(title, 300, `${heading}. ${body}`, title))).toBe('pass');
    });

    it('passes a short post about the message that says it is one', async () => {
      const post = '<script type="application/ld+json">{"@type":"BlogPosting","headline":"x"}</script>';
      expect(await status(page(heading, 300, post))).toBe('pass');
    });
  });

  it('reads Turkish capitals, dotted and dotless', async () => {
    for (const title of ['SAYFA BULUNAMADI', 'Sayfa Bulunamadı', 'SAYFA BULUNAMADİ', 'sayfa bulunamadi']) {
      expect(await status(page(title, 200)), title).toBe('fail');
    }
    expect(localErrorHeading('SAYFA BULUNAMADI')).toEqual({ phrase: 'sayfa bulunamadı', certain: true });
  });

  it('names the page the phrase was found on as the page spells its language', async () => {
    const context = createTestContext(page('Bulunamadı', 3, '404 sayfa bulunamadı', 'Bulunamadı'));
    const result = await soft404Rule.run(context);
    expect(result.message).toContain('title reads "bulunamadı"; H1 reads "bulunamadı"; the text says "sayfa bulunamadı"');
  });

  it('counts an error number alone only on a nearly empty page', async () => {
    expect(await status(page('Hata 404', 40))).toBe('fail');
    expect(await status(page('Hata 404', 300))).toBe('pass');
  });

  it('passes a search without results', async () => {
    expect(await status(page('Arama', 30, 'Sonuç bulunamadı.'))).toBe('pass');
  });
});

describe('soft-404 on hostile input', () => {
  it('normalises a long run of punctuation in linear time', () => {
    const hostile = '!'.repeat(200_000) + 'x';
    const started = performance.now();
    errorShapedHeading(hostile);
    errorShapedBody(hostile);
    localErrorHeading(hostile);
    localErrorHeading(' '.repeat(200_000) + 'x');
    localErrorHeading('('.repeat(200_000) + 'x');
    // About 300 ms on an idle machine and a second on a busy one; reading all
    // of it with a backtracking pattern takes far longer than this limit
    expect(performance.now() - started).toBeLessThan(5000);
  });
});

describe('a phrase about a case', () => {
  const notes = (text: string) => page('Release 1.10', 20, text, '1.10');

  it('is not the page speaking of itself', async () => {
    expect(await status(notes('Fixed a regression when the cache dir does not exist.'))).toBe('pass');
    expect(await status(notes('Changed the exit code of the check command if the lock file does not exist'))).toBe('pass');
  });

  it('does not hide the same words said outright', async () => {
    expect(await status(notes('This product is no longer available.'))).toBe('fail');
    expect(await status(notes('The page you requested could not be found.'))).toBe('fail');
    expect(await status(notes('If you typed the address, the page could not be found.'))).toBe('fail');
    expect(await status(notes('Tell us when a file does not exist. This file does not exist.'))).toBe('fail');
    expect(await status(notes('Not sure whether you typed it right \u2013 this page does not exist.'))).toBe('fail');
  });

  it('ends with its paragraph, list item or line, full stop or not', async () => {
    const shop = (body: string) => status(`<html><head><title>Shop</title></head><body>${body}</body></html>`);
    expect(await shop('<ul><li><a>When to see a doctor</a></li><li><a>Shoes</a></li></ul><p>The page you requested could not be found</p>')).toBe('fail');
    expect(await shop('<h1>Oops</h1><p>Check if you typed it right</p><p>This page does not exist</p>')).toBe('fail');
    expect(await shop('<p>Check if you typed it right<br>This page does not exist</p>')).toBe('fail');
    expect(await shop('<ul><li>Fixed a crash when the <code>cache</code> dir does not exist</li></ul>')).toBe('pass');
  });
});
