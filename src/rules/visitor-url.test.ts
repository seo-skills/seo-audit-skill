import { describe, expect, it } from 'vitest';
import { createTestContext } from '../testing/test-context.js';
import { redirectTypeRule } from './redirect/type.js';
import { isAccountFormUrl, isSignInUrl, isVisitorUrl } from './visitor-url.js';

const at = (path: string) => `https://shop.test${path}`;

describe('isSignInUrl', () => {
  it.each([
    '/UyeGiris', '/UyeGiris.aspx', '/UyeGiris?ReturnUrl=%2FHesabim', '/uye_girisi', '/%C3%BCye-giri%C5%9Fi', '/ÜyeGirişi', '/kullanıcı-girişi', '/giriş-yap', '/KullaniciGirisi', '/uye-girisi-sayfasi',
    '/Login', '/account/Log-In', '/SignIn.html', '/wp-login.php', '/MemberLogin', '/seConnecter', '/IniciarSesion', '/Iniciar-Sess%C3%A3o', '/Einloggen', '/inloggen',
    '/docs/login',
  ])('knows %s', (path) => {
    expect(isSignInUrl(at(path))).toBe(true);
  });

  it.each([
    '/the-god-login', '/why-do-login-dialogs-have-a-user-field', '/kultur-girisiminden', '/girisimci', '/uyelik-sozlesmesi', '/meclis-uyeleri', '/usb-girisli-urunler',
    '/blog/how-to-implement-login', '/bilgi-bankasi/panel/login', '/docs/cli/account/login', '/legacy/doc/cookbook/login', '/designing', '/girisim',
  ])('does not take %s for one', (path) => {
    expect(isSignInUrl(at(path))).toBe(false);
  });
});

it('the other pages of a visitor are known in any spelling too', () => {
  for (const path of ['/MyAccount', '/My-Account', '/WishList', '/ShoppingCart.aspx', '/MonCompte', '/mein-konto', '/Sepetim']) expect(isVisitorUrl(at(path)), path).toBe(true);
  for (const path of ['/account/how-to-close', '/help/account', '/legacy/doc/cookbook/1_2/en/shopping_cart', '/accounting', '/cartoon']) expect(isVisitorUrl(at(path)), path).toBe(false);
  expect(isAccountFormUrl(at('/LostPassword'))).toBe(true);
});

it('redirect-type passes a temporary redirect to such a form, and not one to an article', async () => {
  const judge = async (to: string) =>
    (await redirectTypeRule.run(createTestContext('', { url: at('/Hesabim'), finalUrl: at(to), redirectChain: [{ url: at('/Hesabim'), statusCode: 302 }, { url: at(to), statusCode: 200 }] }))).status;
  expect(await judge('/UyeGiris?ReturnUrl=%2FHesabim')).toBe('pass');
  expect(await judge('/the-god-login')).toBe('warn');
});
