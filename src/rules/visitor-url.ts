/**
 * Addresses that lead to a visitor's own pages or act for the visitor: sign-in,
 * account, basket, checkout, wish list, "add to basket". They are kept out of
 * the index on purpose, so what is wrong on a page to be found is right on them.
 */

/** One path segment that names the sign-in form, in the languages the link-text lists read */
const SIGN_IN =
  /^(?:log-?in|log-?on|sign-?in|sign_in|servicelogin|wp-login\.php|signin-?identifier|giris|giris-yap|uye-girisi|anmelden|einloggen|connexion|se-connecter|iniciar-sesion|acceder|accedi|entrar)(?:\.\w{2,5})?$/i;

/** One path segment that names another page of the visitor's own */
const OWN_PAGE =
  /^(?:my-?account|account|cart|basket|shopping-?(?:cart|bag|basket)|checkout|wish-?list|favou?rites|register|sign-?up|log-?out|sign-?out|sepet(?:im)?|hesabim|odeme|favorilerim|warenkorb|kasse|merkzettel|mein-konto|panier|mon-compte|carrito|mi-cuenta|carrello|carrinho)(?:\.\w{2,5})?$/i;

/** A query parameter that makes a request do something: WooCommerce, its wish lists and WordPress comments */
const ACTION_PARAM = /^(?:add[-_]to[-_]\w+|remove[-_]item|undo[-_]item|replytocom|logout)$/i;

function segmentsOf(url: string): string[] {
  try {
    return new URL(url).pathname.split('/').filter(Boolean);
  } catch {
    return [];
  }
}

/** Whether a URL is a sign-in form: `/account/login/`, `accounts.google.com/v3/signin/identifier` */
export function isSignInUrl(url: string): boolean {
  return segmentsOf(url).some((segment) => SIGN_IN.test(segment));
}

/** Whether a URL ends on a page of the visitor's own, the sign-in form included. An article below one (`/account/how-to-close`) is none */
export function isVisitorUrl(url: string): boolean {
  const last = segmentsOf(url).at(-1);
  return last !== undefined && (SIGN_IN.test(last) || OWN_PAGE.test(last));
}

/** Whether opening a URL does something instead of showing a page: `?add-to-cart=740` */
export function isActionUrl(url: string): boolean {
  try {
    return [...new URL(url).searchParams.keys()].some((name) => ACTION_PARAM.test(name));
  } catch {
    return false;
  }
}
