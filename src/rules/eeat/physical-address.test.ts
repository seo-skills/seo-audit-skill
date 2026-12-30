import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { physicalAddressRule } from './physical-address.js';

const run = (body: string) => physicalAddressRule.run(createTestContext(`<html><body><main><div class="cart">0</div></main>${body}</body></html>`, { url: 'https://example.com/' }));
const bare = (body: string) => physicalAddressRule.run(createTestContext(`<html><body><main>${body}</main></body></html>`, { url: 'https://example.com/' }));

describe('eeat-physical-address: how an address is written', () => {
  it.each([
    'İpek Sokak No.5, 34433 Beyoğlu, İstanbul',
    'Irmak Caddesi No: 13 Dolapdere Beyoğlu 34435 İstanbul',
    'Örnek Mah. Lale Sk. 34710 Kadıköy',
    'Karl-Beispiel-Allee 10, 30625 Hannover',
    'Berliner Straße 12a · 10115 Berlin',
    'Van Voorbeeldstraat 200, 1013 CP Amsterdam',
  ])('knows "%s"', async (address) => {
    expect((await run(`<footer>Shop ${address}</footer>`)).message).toMatch(/address found/);
  });

  it.each(['Bu caddesi çok sevilen bir semt', 'Der Weg 10 Jahre nach der Gründung', 'Tel: 34433 55 66'])('does not take "%s" for one', async (text) => {
    expect((await run(`<footer>${text}</footer>`)).status).toBe('warn');
  });

  it('stays quick on a long footer', async () => {
    const start = Date.now();
    await run(`<footer>${'Sokak Straße 12 word '.repeat(4000)}</footer>`);
    expect(Date.now() - start).toBeLessThan(3000);
  });
});

describe('eeat-physical-address: where it stands', () => {
  it('finds an address outside a footer, and shows it from its first word', async () => {
    const result = await run('<table><tr><td>Sample Ltd. Voorbeeldstraat 200, 1013 CP Amsterdam</td></tr></table>');
    expect(result.details).toMatchObject({ addresses: [{ source: 'Page text', value: 'Voorbeeldstraat 200, 1013 CP Amsterdam' }] });
  });
});

describe('eeat-physical-address: who sells', () => {
  it.each([
    ['a button to another shop', '<a class="store-button" href="https://store.test/app">Get it</a>'],
    ['a list of themes others sell', '<div class="product-card"><a href="https://theme.test/">Theme</a><span class="price">Free</span></div>'],
  ])('is not the site with %s', async (_, body) => {
    expect((await bare(body)).status).toBe('pass');
  });

  it('is the site whose products open on it', async () => {
    expect((await bare('<div class="product-card"><a href="/theme">Theme</a><span class="price">$5</span></div>')).status).toBe('warn');
  });
});
