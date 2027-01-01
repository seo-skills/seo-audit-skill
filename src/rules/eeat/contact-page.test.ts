import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { contactPageRule } from './contact-page.js';

const run = async (html: string, url = 'https://www.example.com/shoes') => contactPageRule.run(createTestContext(`<main><p>Shoes</p>${html}</main>`, { url }));
const status = async (html: string, url?: string): Promise<string> => (await run(html, url)).status;

describe('the link to the contact page', () => {
  it('is known by its name in other languages and in capitals', async () => {
    for (const text of ['Contatto', 'BİZE ULAŞIN', 'İletişim Formu', 'İLETİŞİM BİLGİLERİ', 'اتصل بنا', 'About/Contact', 'Hilfe & Kontakt', 'Mentions légales et contact', 'Yardım ve İletişim', 'Künye/İletişim', 'Contact en openingstijden', 'Öppettider och kontakt', 'FAQ & Contact', 'Datenschutz und Kontakt', 'Contact and opening hours']) {
      expect(await status(`<a href="/p/12">${text}</a>`), text).toBe('pass');
    }
  });

  it('is known where a word joins it to another page', async () => {
    for (const text of ['Mentions légales et contact', 'Impressum und Kontakt', 'Aviso legal y contacto', 'Ajuda e contato', 'Hulp en contact', 'Yardım ve İletişim', 'Pomoc i kontakt', 'Pomoc a kontakt', 'Hjälp och kontakt', 'Kontakt und Anfahrt', 'Support and contact', 'Contact us and support', 'Contact et accès']) {
      expect(await status(`<a href="/p/12">${text}</a>`), text).toBe('pass');
    }
    for (const text of ['Contact and lens care', 'Contact a friend', 'Request a contact', 'Kontaktgrill und Pfanne', 'News, press and contact', 'Kontakt, Pfanne und Grill', 'Kontakt, Datenschutz und Pfanne', 'Restez en contact', 'Mantente en contacto', 'Lenses and contact', 'Körper und Kontakt', 'Nähe und Kontakt', 'Eczéma et contact', 'Contacto y piel', 'Kadın ve İletişim', 'Medya ve İletişim', 'Bilgi ve İletişim', 'Gardez en contact', 'Comunicación y contacto', 'Contact a team']) {
      expect(await status(`<a href="/p/12">${text}</a>`), text).toBe('warn');
    }
  });

  it('is known by its address: a section, a language, a form', async () => {
    for (const path of ['/contact/sales', '/en-gb/contact/sales', '/contact-en', '/contact-eu_de', '/iletisim-formu', '/ar/iletisim-3/']) {
      expect(await status(`<a href="${path}">Write</a>`), path).toBe('pass');
    }
  });

  it('is known by what its image says', async () => {
    expect(await status('<a href="tel.html"><img src="t.gif" alt="Contact"></a>')).toBe('pass');
  });

  it('is no product, no post and no other site', async () => {
    for (const link of ['<a href="/p/kontaktgrill-2000">Kontaktgrill 2000 W</a>', '<a href="/contact-lenses">Contact lenses</a>', '<a href="/blog/contact/forms-in-php">Forms</a>', '<a href="https://other.test/iletisim-formu">İletişim Formu</a>']) {
      expect(await status(link), link).toBe('warn');
    }
  });

  it('is asked to be a link where a script opens it', async () => {
    const result = await run('<div role="link" tabindex="0">Hilfe &amp; Kontakt</div>');
    expect(result.status).toBe('warn');
    expect(result.message).toContain('is no link');
  });
});

describe('the ways to reach the owner', () => {
  const email = '<a href="mailto:info@example.com">Mail</a>';

  it('count a WhatsApp number, not a share link', async () => {
    expect(await status(`${email}<a href="https://wa.me/908500000000?text=Hi">Write</a>`)).toBe('pass');
    expect(await status(`${email}<a href="https://wa.me/?text=https%3A%2F%2Fexample.com">Share</a>`)).toBe('warn');
  });

  it('count no payment form and no address in example code', async () => {
    const form = (field: string): string => `<form><input type="text" name="name"><textarea name="billing_address"></textarea>${field}</form>`;
    expect((await run(form(''))).details?.contactMethods).toEqual(['contact form']);
    expect((await run(form('<input name="cc_number" autocomplete="cc-number">'))).details?.contactMethods).toEqual([]);
    expect((await run('<pre><code>to: jane@example.org</code></pre>')).details?.contactMethods).toEqual([]);
    expect((await run('<code>jane@example.org</code><p>info@example.com</p>')).details?.contactMethods).toEqual(['email (visible)']);
  });
});

it('does not ask the contact page to link itself', async () => {
  expect((await run('<a href="tel:+905000000000">Call</a>', 'https://www.example.com/iletisim')).status).toBe('pass');
  const empty = await run('', 'https://www.example.com/iletisim');
  expect(empty.status).toBe('warn');
  expect(empty.message).toContain('shows no contact method');
});

describe('an address written so that robots do not read it', () => {
  it('is an e-mail address', async () => {
    for (const text of ['mail [at] shop.test', 'jane (at) example (dot) com', 'jane.doe{at}mail.example.com', 'jane[at]example[dot]co[dot]uk']) {
      expect((await run(`<p>${text}</p>`)).message, text).toContain('email (visible)');
    }
  });

  it('is not a word between two others, nor code', async () => {
    for (const text of ['We meet at example.com', 'the list[at] of it', 'Call <code>list[at] example.com</code>', 'mail [at] shop. Then wait']) {
      expect((await run(`<p>${text}</p>`)).message, text).toContain('No other way to reach you was found here');
    }
  });
});
