/**
 * A window called a disclaimer is accepted, as one called a consent banner is.
 * An offer is reported, whatever legal words are in it and whatever it is called.
 */
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { interstitialsRule } from './interstitials.js';

const verdict = async (body: string, head = ''): Promise<string> =>
  (await interstitialsRule.run(createTestContext(`<html><head>${head}</head><body><main><h1>Bonds</h1>${'<p>What we sell and to whom.</p>'.repeat(9)}</main>${body}</body></html>`))).status;
const box = (inside: string, more = ''): string => `<dialog open class="fixed inset-0 z-50" ${more}>${inside}</dialog>`;
const buttons = (...names: string[]): string => names.map((name) => `<button>${name}</button>`).join('');

/** Windows that sell, sign up or ask for something else, each with words or buttons a legal one has too */
const OFFERS: ReadonlyArray<[string, string]> = [
  ['a newsletter with a field for an address', `<h2>Join our newsletter</h2><p>We use cookies.</p><input type="email">${buttons('I agree')}`],
  ['a newsletter without one', `<h2>Join our newsletter</h2><p>Weekly deals in your inbox.</p><small>See our privacy and cookie policy.</small>${buttons('Accept', 'No thanks')}`],
  ['a discount with a cookie policy', `<h2>Take 20% off your first order</h2><small>By continuing you accept our cookie policy.</small>${buttons('Accept', 'Close')}`],
  ['free shipping beside a word on cookies', `<h2>Free shipping today</h2><small>This site uses cookies.</small>${buttons('I agree')}`],
  ['an app to download', `<h2>Get our app</h2><p>Faster in the app.</p><a href="https://apps.example/x">Download</a><small>Cookies help us.</small>${buttons('Accept')}`],
  ['a sign-up with a password', `<h2>Create your account</h2><input type="password"><label><input type="checkbox">I accept the terms and the cookie policy</label>${buttons('I agree')}`],
  ['a sign-up through another site', `<h2>Sign up free</h2><a href="/g">Continue with Example</a><p>By signing up you agree to our Terms and Cookie Policy</p>${buttons('Accept')}`],
  ['a newsletter form in a frame', `<h2>Newsletter</h2><iframe src="https://form.example/x"></iframe><p>cookie policy</p>${buttons('Accept')}`],
  ['a discount whose script sets a cookie', `<h2>Take 20% off</h2>${buttons('Accept')}<script>document.cookie="promo=1"</script>`],
  ['a discount whose script names cookies', `<h2>Take 20% off</h2>${buttons('Accept')}<script>set_cookie("x"); /* cookie */</script>`],
  ['a request to send notifications', `<h2>Get notifications</h2>${buttons('Accept', 'Later')}`],
  ['a birthday of 18 years', `<h2>Celebrating 18 years</h2><p>Want free shipping?</p>${buttons('Yes', 'No')}`],
  ['a count of 21 countries', `<h2>We ship to over 21 countries</h2><p>Free gift today</p>${buttons('Accept')}`],
  ['a giveaway for adults', `<h2>Win a trip to Rome</h2><p>Must be 18 years or older. No purchase necessary.</p>${buttons('Enter')}`],
  ['a giveaway for adults in Turkish', `<h2>Hediye çeki kazan</h2><p>18 yaş üstü katılabilir.</p>${buttons('Evet', 'Hayır')}`],
  ['a discount in dollars', `<h2>21 years of style: save $30</h2>${buttons('Shop 21 new styles')}`],
  ['an offer whose terms apply', `<h2>Free coffee for a month</h2><h6>Terms and conditions apply</h6>${buttons('Accept')}`],
  ['a gift with a note', `<h2>Free coffee</h2><p class="d">x</p>${buttons('I agree')}`],
  ['a discount with a legal notice', `<h2>Take 20% off</h2><small>See our terms of use and legal notice.</small>${buttons('Accept')}`],
  ['an offer to accept', `<h2>20% off</h2><p>cookies</p>${buttons('Accept offer')}`],
  ['a bakery', `<h2>Free cookies with every order!</h2>${buttons('Accept')}`],
  ['a newsletter in Turkish', `<h2>Fırsatlardan haberdar olun</h2><p>Kampanya iletileri icin KVKK aydinlatma metnini okudum.</p>${buttons('Onaylıyorum', 'Daha sonra')}`],
  ['a discount in Turkish', `<h2>İlk siparişe 100 TL indirim</h2><small>Çerez politikası</small>${buttons('Kabul et')}`],
  ['a box around an offer and a cookie bar', `<div class="promo"><h2>Take 20% off</h2>${buttons('Shop now')}</div><div class="bar">We use cookies ${buttons('Accept all')}</div>`],
];

describe('mobile-interstitials, a window that offers something', () => {
  it.each(OFFERS)('FIXED is reported: %s', async (_, inside) => {
    expect(await verdict(box(inside))).toBe('fail');
  });
  it.each(OFFERS)('is reported under the name of a disclaimer too: %s', async (_, inside) => {
    expect(await verdict(box(inside, 'id="disclaimer-1"'))).toBe('fail');
  });
  it('is reported when its name says that it has a disclaimer, or sells', async () => {
    const plain = `<h2>Coffee</h2>${buttons('I agree')}`;
    expect(await verdict(`<div class="fixed inset-0 has-disclaimer">${plain}</div>`)).toBe('fail');
    expect(await verdict(`<div class="fixed inset-0 promo disclaimer">${plain}</div>`)).toBe('fail');
    expect(await verdict(box(`<h2>Winter sale</h2>${buttons('I agree')}`, 'id="disclaimer"'))).toBe('fail');
    expect(await verdict(box(`<h2>Coffee</h2>${buttons('Subscribe')}`, 'id="disclaimer"'))).toBe('fail');
  });
});

describe('mobile-interstitials, a disclaimer', () => {
  const TERMS = "<p>Not an offer to sell, or a solicitation to buy or subscribe to, any securities. They may not be eligible for sale in some countries, and nobody should purchase, hold or otherwise deal in them on this advice. Not for residents of some countries.</p>";
  it('FIXED is accepted by the name of the window', async () => {
    expect(await verdict(box(`<h2>Disclaimer Euro Bonds</h2>${TERMS}${buttons('I agree', "I don't agree")}`, 'id="disclaimer-7"'))).toBe('pass');
    expect(await verdict(box(`<h2>Disclaimer Euro-Anleihen</h2><p>Text</p>${buttons('Ich stimme zu.', 'Ich stimme nicht zu.')}`, 'id="investor-disclaimer"'))).toBe('pass');
  });
  it('is reported when only its text says so: an offer says the same', async () => {
    expect(await verdict(box(`<h2>Disclaimer</h2>${TERMS}${buttons('I agree')}`))).toBe('fail');
  });
});

describe('mobile-interstitials, CSS of a shadow root', () => {
  const drawer = (css: string): string => `<my-drawer><template shadowrootmode="open"><style>${css}</style><dialog><slot></slot></dialog></template></my-drawer>`;
  const offer = box(`<h2>Take 20% off</h2>${buttons('Shop now')}`);

  it.each(['dialog{display:none}', 'dialog{display:none;&[open]{display:none}}', 'dialog{transform:translate(100%,0)}'])('FIXED does not close a window outside it: %s', async (css) => {
    expect(await verdict(drawer(css) + offer)).toBe('fail');
  });

  it('closes a window in the same root', async () => {
    const inside = (css: string) => `<my-drawer><template shadowrootmode="open"><style>${css}</style>${offer}</template></my-drawer>`;
    expect(await verdict(inside('dialog{transform:translate(100%,0)}'))).toBe('pass');
    expect(await verdict(inside('p{color:red}'))).toBe('fail');
  });

  it("still reads the page's own", async () => {
    expect(await verdict(offer, '<style>dialog{display:none}</style>')).toBe('pass');
  });
});
