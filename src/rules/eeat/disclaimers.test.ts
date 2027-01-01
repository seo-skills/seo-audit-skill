import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { disclaimersRule } from './disclaimers.js';

/** A page that says it is a medical one; `type` tells otherwise */
const page = (title: string, text: string, lang = 'en', type = 'MedicalWebPage'): string => `<html lang="${lang}"><head><title>${title}</title><script type="application/ld+json">{"@type":"${type}"}</script></head><body><main><h1>${title}</h1><p>${text}</p></main></body></html>`;
const status = async (html: string, path = '/blog/a-post'): Promise<string> => (await disclaimersRule.run(createTestContext(html, { url: `https://example.com${path}` }))).status;
const ADVICE = 'The treatment eases symptoms. Ask for a diagnosis before a therapy, and tell the doctor of other medications.';

describe('eeat-disclaimers', () => {
  it('asks advice for a disclaimer, and knows one in other languages', async () => {
    expect(await status(page('Diabetes treatment', ADVICE))).toBe('warn');
    expect(await status(page('Diabetes treatment', ADVICE, 'en', 'Article'))).toBe('not-measured');
    for (const said of ['Bu içerik tavsiye niteliği taşımamaktadır.', 'Bu yazı reçete niteliği taşımaz.', 'Dieser Text ersetzt keine ärztliche Beratung.', 'Ce contenu ne remplace pas un avis médical.', 'Este contenido no sustituye el consejo médico.']) {
      expect(await status(page('Diabetes treatment', `${ADVICE} ${said}`)), said).toBe('pass');
    }
  });

  it('takes one word said often for a name, not for a subject', async () => {
    expect(await status(page('Crypto module', 'crypto.sign() and crypto.verify() are in the crypto module. '.repeat(8)), '/api/crypto.html')).toBe('pass');
    expect(await status(page('Remedy Studio', 'Remedy Studio builds sites. '.repeat(8)))).toBe('pass');
  });

  it('asks neither a customer story nor a template for one', async () => {
    expect(await status(page('Diabetes treatment', ADVICE), '/customers/acme-clinic')).toBe('pass');
    expect(await status(page('Diabetes treatment', ADVICE), '/form-templates/patient-intake')).toBe('pass');
    expect(await status(page('Diabetes treatment', ADVICE), '/en/case/acme-clinic')).toBe('pass');
  });

  it('takes a diet of news for no diet', async () => {
    const text = 'Anxiety and depression are often in the feed. Talk about nutrition of the mind and of anxiety.';
    expect(await status(page('A healthier social media diet', text))).toBe('pass');
    expect(await status(page('A healthier low-carb diet', text))).toBe('warn');
  });

  it('reads the page and not its menu', async () => {
    const menu = '<header><ul><li>Banking</li><li>Insurance</li><li>Loans</li><li>Investments</li><li>Pensions</li></ul></header>';
    expect(await status(`<title>Investment holding</title>${menu}<h1>About us</h1><p>We make tyres.</p>`)).toBe('pass');
  });

  it('does not say that a disclaimer is missing in a language it cannot read', async () => {
    expect(await status(page('Diabetes treatment', ADVICE, 'fi'))).toBe('not-measured');
  });
});
