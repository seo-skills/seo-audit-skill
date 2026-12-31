/**
 * A window the law asks for (cookies, an age check, a disclaimer to agree to)
 * is no intrusive one, whatever its class names; any other still is.
 */
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { interstitialsRule } from './interstitials.js';

const verdict = async (body: string, head = ''): Promise<string> =>
  (await interstitialsRule.run(createTestContext(`<html><head>${head}</head><body><main><h1>Bonds</h1>${'<p>What we sell and to whom.</p>'.repeat(9)}</main>${body}</body></html>`))).status;
const box = (inside: string, more = ''): string => `<dialog open class="fixed inset-0 z-50" ${more}>${inside}</dialog>`;
const buttons = (...names: string[]): string => names.map((name) => `<button>${name}</button>`).join('');

describe('mobile-interstitials, a window the law asks for', () => {
  it.each([
    ['a disclaimer named in the id', box(`<p>Not for residents of some countries.</p>${buttons('I agree', "I don't agree")}`, 'id="disclaimer-7"')],
    ['a disclaimer in the title', box(`<h2>Haftungsausschluss</h2><p>Text</p>${buttons('Ich stimme zu.', 'Ich stimme nicht zu.')}`)],
    ['cookies', box(`<p>We use cookies on this site.</p>${buttons('Accept all', 'Reject all')}`)],
    ['cookies in Turkish', box(`<p>Bu sitede çerez kullanıyoruz.</p>${buttons('Kabul et', 'Reddet')}`)],
    ['an age check', box(`<h2>Are you 18 years or older?</h2>${buttons('Yes', 'No')}`)],
    ['an age check in Turkish', box(`<h2>18 yaşından büyük müsünüz?</h2>${buttons('Evet', 'Hayır')}`)],
  ])('FIXED accepts %s', async (_, body) => {
    expect(await verdict(body)).toBe('pass');
  });

  it.each([
    ['an offer', box(`<h2>Take 20% off</h2><p>Terms apply.</p>${buttons('Accept offer', 'No thanks')}`)],
    ['a newsletter that names cookies', box(`<h2>Join us</h2><p>We use cookies.</p><form><input type="email"></form>${buttons('I agree')}`)],
    ['a disclaimer nobody can agree to', box(`<h2>Disclaimer</h2><p>Prices may change.</p>${buttons('Shop now')}`)],
    ['a question with yes and no', box(`<h2>Do you want 18% off?</h2>${buttons('Yes', 'No')}`)],
    ['a disclaimer in the small print', box(`<h2>Spring sale</h2><p>See our disclaimer.</p>${buttons('Accept')}`)],
  ])('still reports %s', async (_, body) => {
    expect(await verdict(body)).toBe('fail');
  });
});

describe('mobile-interstitials, CSS of a shadow root', () => {
  const drawer = (css: string): string => `<my-drawer><template shadowrootmode="open"><style>${css}</style><dialog><slot></slot></dialog></template></my-drawer>`;
  const offer = box(`<h2>Take 20% off</h2>${buttons('Shop now')}`);

  it.each(['dialog{display:none}', 'dialog{display:none;&[open]{display:none}}', 'dialog{transform:translate(100%,0)}'])('FIXED does not close a window outside it: %s', async (css) => {
    expect(await verdict(drawer(css) + offer)).toBe('fail');
  });

  it("still reads the page's own", async () => {
    expect(await verdict(offer, '<style>dialog{display:none}</style>')).toBe('pass');
  });
});
