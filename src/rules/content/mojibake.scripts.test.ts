import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { mojibakeRule } from './mojibake.js';

const status = async (text: string) => (await mojibakeRule.run(createTestContext(`<body><p>${text}</p></body>`))).status;
/** What a page shows of UTF-8 read as Windows-1252 */
const broken = (text: string) => {
  const latin = new Uint8Array(Buffer.from(text, 'utf8'));
  return new TextDecoder('windows-1252').decode(latin);
};

describe('content-mojibake', () => {
  it.each(['Öffnungszeiten', 'Über uns', 'Élan vital', 'İletişim ve şubeler', 'Příliš žluťoučký kůň', 'Привет, мир', 'lietuvių kalbų'])('finds a broken "%s"', async (text) => {
    expect(await status(broken(text))).toBe('fail');
    expect(await status(text)).toBe('pass');
  });

  it.each([
    'NÃO PERCA A PROMOÇÃO',
    '“AMANHÔ, disse ele',
    'The letter “Ô is an A with a tilde',
    'Ångström: 120 Å², 45 Å³ and 5 Å\u00a0wide',
    'The Swedish letters “Å”, “Ä” and “Ö”',
    'Þórður frá Akureyri, Ísland',
    'ESPAÑA – MAÑANA',
    'A–Å–Ä–Ö',
  ])('takes "%s" for real text', async (text) => {
    expect(await status(text)).toBe('pass');
  });
});
