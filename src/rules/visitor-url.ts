/**
 * Addresses that lead to a visitor's own pages or act for the visitor: sign-in,
 * account, basket, checkout, wish list, "add to basket". They are kept out of
 * the index on purpose, so what is wrong on a page to be found is right on them.
 */

/** One path segment that names the sign-in form, in the languages the link-text lists read */
const SIGN_IN =
  /^(?:log-?in(?:-?page)?|log-?on|sign-?in|sign_in|servicelogin|wp-login\.php|signin-?identifier|oturum-?ac|customer_authentication|giris|giris-yap|kullanici-girisi|uye-girisi(?:-sayfasi)?|anmelden|einloggen|connexion|se-connecter|iniciar-sesion|acceder|accedi|entrar)(?:\.\w{2,5})?$/i;

/** One path segment that names another page of the visitor's own */
const OWN_PAGE =
  /^(?:my-?account|account|cart|basket|shopping-?(?:cart|bag|basket)|checkout|wish-?list|favou?rites|register|sign-?up|(?:lost|forgot|reset)-?password|resend-?activation|log-?out|sign-?out|sepet(?:im)?|hesabim|odeme|favorilerim|warenkorb|kasse|merkzettel|mein-konto|panier|mon-compte|carrito|mi-cuenta|carrello|carrinho)(?:\.\w{2,5})?$/i;

/** A network named in `?share=mastodon`: the address of a share button, which sends the visitor there */
const SHARE_TARGET = /^(?:facebook|twitter|x|linkedin|mastodon|bluesky|threads|reddit|pinterest|tumblr|telegram|pocket|email|jetpack-whatsapp|whatsapp|skype|nextdoor)$/i;

/** A query parameter that makes a request do something: WooCommerce, its wish lists and WordPress comments */
const ACTION_PARAM = /^(?:add[-_]to[-_]\w+|remove[-_]item|undo[-_]item|replytocom|logout)$/i;

/** The page a front controller is asked for, written as a path: `index.php?route=account/login` */
const ROUTE = /^[\w-]+(?:\/[\w-]+)+$/;

/**
 * The steps of an address. Where one script serves every page, the path names
 * the script and the first path-like parameter names the page. A return address
 * (`?next=/account/login`) starts with a slash or a scheme, and is none.
 */
function segmentsOf(url: string): string[] {
  try {
    const { pathname, searchParams } = new URL(url);
    const segments = pathname.split('/').filter(Boolean);
    if (segments.length > 0 && !/\.php$/i.test(segments[segments.length - 1])) return segments;
    const route = [...searchParams.values()].find((value) => ROUTE.test(value));
    return route === undefined ? segments : [...segments, ...route.split('/')];
  } catch {
    return [];
  }
}

/** Where a sign-in form sends the visitor back to: `/users/auth/?next=/users/orders/` */
const RETURN_PARAM = /^(?:next|return|return_?(?:to|url)|redirect(?:_?(?:to|url|uri))?|continue)$/i;

/** Whether an address ends on `/auth` and names the page it stands in front of */
function isAuthWithReturn(url: string, segments: readonly string[]): boolean {
  return /^auth$/i.test(segments.at(-1) ?? '') && [...new URL(url).searchParams].some(([name, value]) => RETURN_PARAM.test(name) && value !== '');
}

/** Whether a URL is a sign-in form: `/account/login/`, `accounts.google.com/v3/signin/identifier` */
export function isSignInUrl(url: string): boolean {
  const segments = segmentsOf(url);
  // The page where OAuth asks who the visitor is, with a token for this visit in its address
  if (segments.some((segment, i) => /^oauth2?$/i.test(segment) && /^authorize$/i.test(segments[i + 1] ?? ''))) return true;
  return segments.some((segment) => SIGN_IN.test(segment)) || isAuthWithReturn(url, segments);
}

/** One path segment that names a help center: `/help/account` lists the articles about accounts */
const HELP = /^(?:help|help-?cent(?:er|re)|docs|documentation|knowledge-?base|yardim|hilfe|aide|ayuda|ajuda)$/i;

/** Whether a URL ends on a page of the visitor's own, the sign-in form included. An article below one (`/account/how-to-close`) is none */
export function isVisitorUrl(url: string): boolean {
  const segments = segmentsOf(url);
  const last = segments.at(-1);
  return last !== undefined && (SIGN_IN.test(last) || (OWN_PAGE.test(last) && !segments.slice(0, -1).some((segment) => HELP.test(segment))));
}

/** One path segment that names a form about an account, which stands alone as a sign-in form does */
const ACCOUNT_FORM = /^(?:register|sign-?up|(?:lost|forgot|reset)-?password|resend-?activation)(?:\.\w{2,5})?$/i;

/** Whether a URL ends on the form that opens an account or gets back into one: `/register`, `/lost-password` */
export function isAccountFormUrl(url: string): boolean {
  return isVisitorUrl(url) && ACCOUNT_FORM.test(segmentsOf(url).at(-1) ?? '');
}

/** Whether opening a URL does something instead of showing a page: `?add-to-cart=740`, `?share=mastodon` */
export function isActionUrl(url: string): boolean {
  try {
    return [...new URL(url).searchParams].some(([name, value]) => ACTION_PARAM.test(name) || (name === 'share' && SHARE_TARGET.test(value)));
  } catch {
    return false;
  }
}

/** One path segment that names a page made for its form: contact, or asking for a demo */
export const CONTACT_OR_DEMO = /^(?:contact(?:-us)?|contacto|contato|contatti|kontakt|iletisim|bize-ulasin)(?:-|$)|(?:^|-)demo(?:-|$)/i;

/** Whether a URL ends on a contact or demo page, which is as long as its form needs */
export function isContactOrDemoUrl(url: string): boolean {
  return CONTACT_OR_DEMO.test(segmentsOf(url).at(-1) ?? '');
}

/** One path segment that is the name of a legal page, whole: `/blog/privacy-in-schools` is an article */
const LEGAL =
  /^(?:(?:website-)?terms(?:-(?:of-(?:use|services?)|and-conditions|conditions))?|privacy(?:-(?:policy|notice|statement))?|cookies?(?:-(?:policy|notice|settings))?|gdpr|legal(?:-notice)?|imprint|impressum|datenschutz|kvkk|gizlilik(?:-politikasi)?)(?:\.\w{2,5})?$/i;

/** Whether a URL ends on a legal page: terms, privacy, cookies, an imprint */
export function isLegalUrl(url: string): boolean {
  return LEGAL.test(segmentsOf(url).at(-1) ?? '');
}
