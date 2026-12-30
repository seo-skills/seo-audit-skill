// Regression: privacy and terms links written with accents or in Portuguese were missed
// Found on a 3,900-page Next.js site crawl, 2026-12-10
//
// The site's footers link "Política de privacidad" (Spanish) and "Política de
// Privacidade" and "Termos de Serviço" (Portuguese). The patterns were written
// without accents and had no Portuguese, so eeat-privacy-policy warned on 99%
// of the Spanish and Portuguese pages and eeat-terms-of-service on 99% of the
// Portuguese ones. Matching now drops accents first, from text and hrefs, and
// Portuguese and Turkish wordings are recognized.
import { describe, it, expect } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { privacyPolicyRule } from './privacy-policy.js';
import { termsOfServiceRule } from './terms-of-service.js';
import { foldAccents, foldHref } from './fold-accents.js';

/** A page with one footer link and a sign-up button, so a missing terms link warns */
function footer(link: string): string {
  return `<html><body><button>Sign Up</button><footer>${link}</footer></body></html>`;
}

describe('eeat-privacy-policy reads accented and Portuguese links', () => {
  it.each([
    ['Spanish with the accent', '<a href="/es/legal">Política de privacidad</a>'],
    ['Portuguese', '<a href="/pt-br/legal">Política de Privacidade</a>'],
    ['a Spanish URL slug', '<a href="/es/politica-de-privacidad">Leer</a>'],
    ['a Portuguese URL slug', '<a href="/pt-br/politica-de-privacidade">Ler</a>'],
    ['a percent-encoded accented slug', '<a href="/es/pol%C3%ADtica-de-privacidad">Leer</a>'],
  ])('passes %s', async (_label, link) => {
    const result = await privacyPolicyRule.run(createTestContext(footer(link)));
    expect(result.status).toBe('pass');
    expect(result.details?.inFooter).toBe(true);
  });

  it.each([
    ['Turkish "Gizlilik Politikası"', '<a href="/tr/yasal">Gizlilik Politikası</a>'],
    ['Turkish in capitals, with dotted İ', '<a href="/tr/yasal">GİZLİLİK POLİTİKASI</a>'],
    ['Turkish "Kişisel Verilerin Korunması"', '<a href="/tr/yasal">Kişisel Verilerin Korunması</a>'],
    ['Turkish "KVKK Aydınlatma Metni"', '<a href="/tr/yasal">KVKK Aydınlatma Metni</a>'],
    ['a Turkish URL slug', '<a href="/tr/kvkk">Oku</a>'],
  ])('passes %s', async (_label, link) => {
    const result = await privacyPolicyRule.run(createTestContext(footer(link)));
    expect(result.status).toBe('pass');
  });

  it('keeps the href as the page wrote it in the details', async () => {
    const result = await privacyPolicyRule.run(createTestContext(footer('<a href="/es/pol%C3%ADtica-de-privacidad">Leer</a>')));
    expect((result.details?.links as Array<{ href: string }>)[0].href).toBe('/es/pol%C3%ADtica-de-privacidad');
  });

  it('still warns when no link names a privacy policy', async () => {
    const result = await privacyPolicyRule.run(createTestContext(footer('<a href="/pt-br/sobre">Sobre nós</a>')));
    expect(result.status).toBe('warn');
  });
});

describe('eeat-terms-of-service reads accented and Portuguese links', () => {
  it.each([
    ['Portuguese "Termos de Serviço"', '<a href="/pt-br/legal">Termos de Serviço</a>'],
    ['Portuguese "Termos de Uso"', '<a href="/pt-br/legal">Termos de Uso</a>'],
    ['Portuguese "Termos e Condições"', '<a href="/pt-br/legal">Termos e Condições</a>'],
    ['Spanish "Términos y condiciones"', '<a href="/es/legal">Términos y condiciones</a>'],
    ['a Portuguese URL slug', '<a href="/pt-br/termos-de-uso">Ler</a>'],
    ['a Spanish URL slug', '<a href="/es/terminos-y-condiciones">Leer</a>'],
    ['Turkish "Kullanım Koşulları"', '<a href="/tr/yasal">Kullanım Koşulları</a>'],
    ['Turkish in capitals "HİZMET ŞARTLARI"', '<a href="/tr/yasal">HİZMET ŞARTLARI</a>'],
    ['Turkish "Üyelik Sözleşmesi"', '<a href="/tr/yasal">Üyelik Sözleşmesi</a>'],
    ['a Turkish URL slug', '<a href="/tr/kullanim-kosullari">Oku</a>'],
  ])('passes %s', async (_label, link) => {
    const result = await termsOfServiceRule.run(createTestContext(footer(link)));
    expect(result.status).toBe('pass');
    expect(result.details?.hasTermsOfService).toBe(true);
  });

  it('does not take a thermostat product page for a terms page', async () => {
    const result = await termsOfServiceRule.run(createTestContext(footer('<a href="/pt-br/termostato-digital">Termostato</a>')));
    expect(result.details?.hasTermsOfService).toBe(false);
  });
});

describe('foldAccents and foldHref', () => {
  it('drops accents and keeps letters that have none to drop', () => {
    expect(foldAccents('Política Serviço Condições confidentialité')).toBe('Politica Servico Condicoes confidentialite');
    expect(foldAccents('Gizlilik Politikası Straße')).toBe('Gizlilik Politikası Straße');
  });

  it('leaves a malformed escape as written', () => {
    expect(foldHref('/privacy%E0%A4%A')).toBe('/privacy%E0%A4%A');
  });
});
