import type { AuditContext, RuleResult } from '../../types.js';
import { defineRule, notMeasured } from '../define-rule.js';
import { TERMS_LINK_TEXT, everyLanguage } from '../local-phrases.js';
import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import { foldAccents, foldHref } from './fold-accents.js';
import { legalHubLink, namesLegalPage } from './legal-link.js';
import { isBotProtection } from '../../pages/bot-protection.js';
import { extractJsonLdScripts, extractTypedItems } from '../schema/utils.js';
import { missingLink, soughtPage } from './missing-link.js';
import { NOT_THE_SITE, REPLIES, leadsToAnotherSite, linksNeedRender, namedWith, shopParts } from './page-elements.js';
import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';
import { isHomepageUrl } from '../content/page-kind.js';

/**
 * Terms of service link detection patterns. Text and hrefs are matched with
 * their accents removed (see `foldAccents`), so patterns are written without
 * them.
 */
const TOS_PATTERNS = {
  // Link text patterns (case insensitive)
  linkText: [
    /terms\s*(of\s*)?(service|use)/i,
    /terms\s*(&|and)\s*conditions/i,
    /user\s*agreement/i,
    /service\s*agreement/i,
    /legal\s*terms/i,
    /\bprivacy\s*(?:&|and)\s*terms\b/i,
    /\bterms\s*(?:&|and)\s*privacy\b/i,
    ...everyLanguage(TERMS_LINK_TEXT),
  ],
  // URL path patterns
  urlPaths: [
    /\/terms[-_]?of[-_]?service/i,
    /\/terms[-_]?of[-_]?use/i,
    /\/terms[-_]?and[-_]?conditions/i,
    /\/legal\/terms/i,
    /\/user[-_]?agreement/i,
    /\/service[-_]?agreement/i,
  ],
  // Common ToS URLs
  urls: [
    'terms-of-service',
    'terms_of_service',
    'termsofservice',
    'terms-of-use',
    'terms-and-conditions',
    'legal/terms',
    'user-agreement',
    'terminos', // Spanish
    'termos-de-', // Portuguese; "termos" alone is a vacuum flask in Turkish
    'termos-e-',
    'kullanim-kosullari', // Turkish
    'kullanim-sartlari', // Turkish
    'hizmet-sartlari', // Turkish
    'hizmet-kosullari', // Turkish
    'uyelik-sozlesmesi', // Turkish
  ],
  // Words common enough to need reading in their place, see `namesLegalPage`
  words: ['terms', 'tos'],
};

const TERMS = soughtPage({
  what: 'terms of service page',
  named: (text, href) => {
    const address = foldHref(href).toLowerCase();
    return (
      TOS_PATTERNS.linkText.some((pattern) => pattern.test(foldAccents(text))) ||
      TOS_PATTERNS.urlPaths.some((pattern) => pattern.test(address)) ||
      TOS_PATTERNS.urls.some((url) => address.includes(url)) ||
      TOS_PATTERNS.words.some((word) => namesLegalPage(address, word, false))
    );
  },
  near: /(?<!\p{L})(?:terms|tos|eula|agb|(?:general|legal)\s+conditions|conditions\s+of\s+(?:use|sale|service)|conditions\s+(?:generales|d['’]\s*utilisation|de\s+(?:vente|service|uso))|(?:user|service|customer|subscription|membership|licen[cs]e)\s+agreement|acceptable\s+use|legal(?:\s+(?:notices?|information|info|cent(?:er|re)|policies))?$|rechtliche\p{L}*|(?:nutzungs|geschafts|vertrags)bedingungen|mentions\s+legales|aviso\s+legal|condiciones|condicoes|condizioni|terminos|termini|termos(?=\s+(?:de|e|do|gerais))|voorwaarden|gebruiksvoorwaarden|villkor|syarat|feltetelek|sozlesme\p{L}*|kosul\p{L}*|sart(?:lar[ıi]?|name)|yasal(?:\s+\p{L}+)?$|sertler)(?!\p{L})/iu,
  not: (text) => /(?<!\p{L})(?:tesl[ıi]mat|[ıi]ade|kargo|kampanya\p{L}*|cerez\p{L}*|cookies?|delivery|shipping|returns?|refund\p{L}*|privacy|gizlilik|term\s+dates|livraison|envio|versand\p{L}*|calisma|saglik|hava|basvuru|medical|weather|working|market|beta)(?!\p{L})/iu.test(text),
});

/**
 * Looks for a link to a terms of service page (E-E-A-T trust signal)
 *
 * Terms of service define the rules for using a website or service.
 * They demonstrate professionalism and are especially important for:
 * - E-commerce sites
 * - SaaS applications
 * - User-generated content platforms
 * - Membership/subscription services
 *
 * Advisory, and asked only where the page shows two signs of a shop or of
 * accounts: whether a site needs terms is for its owner to say.
 */
export const termsOfServiceRule = defineRule({
  id: 'eeat-terms-of-service',
  name: 'Terms of Service',
  description: 'Checks that a terms of service page is linked',
  category: 'eeat',
  weight: 6,
  advisory: true,

  run(context: AuditContext): RuleResult {
    const { $ } = context;
    const foundLinks: Array<{ href: string; text: string; location: string }> = [];

    // Check all links
    $('a[href]').each((_, el) => {
      const href = $(el).attr('href') || '';
      const text = $(el).text().trim();
      const ariaLabel = $(el).attr('aria-label') || '';
      const title = $(el).attr('title') || '';
      const combinedText = foldAccents(`${text} ${ariaLabel} ${title}`);
      const foldedHref = foldHref(href);

      // Check link text
      for (const pattern of TOS_PATTERNS.linkText) {
        if (pattern.test(combinedText)) {
          const location = detectLocation($, el);
          foundLinks.push({ href, text: text.slice(0, 50), location });
          return;
        }
      }

      // `/campaigns/terms-of-use` behind the word "here" on /campaigns is the licence of what that section offers
      if (isTermsOfSection(href, finalUrlOf(context)) && detectLocation($, el) === 'body') return;

      // Check URL path
      for (const pattern of TOS_PATTERNS.urlPaths) {
        if (pattern.test(foldedHref)) {
          const location = detectLocation($, el);
          foundLinks.push({ href, text: text.slice(0, 50), location });
          return;
        }
      }

      // Check common URLs
      const hrefLower = foldedHref.toLowerCase();
      const location = detectLocation($, el);
      if (
        TOS_PATTERNS.urls.some((url) => hrefLower.includes(url)) ||
        TOS_PATTERNS.words.some((word) => namesLegalPage(hrefLower, word, location === 'footer'))
      ) {
        foundLinks.push({ href, text: text.slice(0, 50), location });
      }
    });

    if (foundLinks.length > 0) {
      const inFooter = foundLinks.some((link) => link.location === 'footer');

      return {
        ruleId: 'eeat-terms-of-service',
        status: 'pass',
        score: 100,
        message: `Terms of service link found${inFooter ? ' in footer' : ''} (${foundLinks.length} link${foundLinks.length > 1 ? 's' : ''})`,
        details: {
          hasTermsOfService: true,
          inFooter,
          links: foundLinks.slice(0, 3),
        },
      };
    }

    const evidence = evidenceOf(context);
    const likelyNeedsToS = siteTypeOf(evidence);

    const hub = likelyNeedsToS ? legalHubLink(context, 'terms') : null;
    if (hub && !hub.empty) {
      return notMeasured(
        'eeat-terms-of-service',
        `No link names terms of service; the footer's "${hub.text}" page may hold them, which this page does not show`,
        { hasTermsOfService: false, siteType: likelyNeedsToS, legalPage: hub.href },
        'could-not-verify'
      );
    }

    if (isBotProtection(context)) {
      return notMeasured('eeat-terms-of-service', NOT_THE_SITE, { hasTermsOfService: false }, 'could-not-verify');
    }

    if (linksNeedRender(context)) {
      return notMeasured(
        'eeat-terms-of-service',
        'This page is built by a script and was not rendered, so whether it links terms of service is not known; rerun with --render',
        { hasTermsOfService: false },
        'needs-render'
      );
    }

    const missing = likelyNeedsToS ? missingLink(context, TERMS) : null;
    if (missing?.settled) {
      return notMeasured('eeat-terms-of-service', missing.message, undefined, 'not-applicable');
    }

    if (likelyNeedsToS && missing) {
      return {
        ruleId: 'eeat-terms-of-service',
        status: 'warn',
        score: 50,
        message: hub
          ? `No link names terms of service, and the footer's "${hub.text}" page has none`
          : `${missing.message}; the page shows ${evidence.slice(0, 2).join(' and ')}, so visitors may look for them`,
        details: {
          hasTermsOfService: false,
          ...(hub && { legalPage: hub.href }),
          ...missing.details,
          siteType: likelyNeedsToS,
          evidence,
          recommendation: 'Link your terms from every page, for example in the footer, by a name that says what they are',
        },
      };
    }

    return notMeasured(
      'eeat-terms-of-service',
      'The page does not show two signs of a shop or of accounts, so no terms of service are asked of it',
      { hasTermsOfService: false, evidence },
      'not-applicable'
    );
  },
});

/** Whether a link leads to a page in the folder of the page it stands on: the section's own terms, not the site's */
function isTermsOfSection(href: string, pageUrl: string): boolean {
  try {
    const page = new URL(pageUrl);
    const own = page.pathname.replace(/\/+$/, '');
    return own.split('/').length > 1 && !isHomepageUrl(pageUrl) && new URL(href, page).pathname.startsWith(`${own}/`);
  } catch {
    return false;
  }
}

/**
 * Detect if element is in header, footer, or main content
 */
function detectLocation($: CheerioAPI, el: Element): string {
  const parents = $(el).parents();

  for (let i = 0; i < parents.length; i++) {
    const parent = parents.eq(i);
    const tagName = parent.prop('tagName')?.toLowerCase() || '';
    const className = parent.attr('class')?.toLowerCase() || '';
    const id = parent.attr('id')?.toLowerCase() || '';
    const role = parent.attr('role')?.toLowerCase() || '';

    if (
      tagName === 'footer' ||
      role === 'contentinfo' ||
      className.includes('footer') ||
      id.includes('footer')
    ) {
      return 'footer';
    }

    if (
      tagName === 'header' ||
      role === 'banner' ||
      className.includes('header') ||
      id.includes('header')
    ) {
      return 'header';
    }

    if (
      tagName === 'nav' ||
      role === 'navigation' ||
      className.includes('nav')
    ) {
      return 'navigation';
    }
  }

  return 'body';
}

/** What a page says where visitors can no longer write */
const CLOSED = /comments\s+(?:are|have\s+been)\s+(?:now\s+)?(?:closed|turned\s+off|disabled)|turned\s+off\s+comments/i;

/** What a cart's own button says or leads to. A button may be styled as one and open something else */
const CART_WORDS = /cart|basket|\bbag\b|checkout|\b(?:buy|shop|order)|sepet|sat[ıi]n\s*al|sipari[şs]|warenkorb|kasse|panier|carrito|carrello|carrinho|winkel/i;

/** What a button for an account says or leads to. A "register" is also a list, as of a house's visitors */
const ACCOUNT_WORDS = /regist|sign[-\s]?(?:up|in)|log[-\s]?in|join|account|enrol|\büye|kay[ıi]t|hesap|anmeld|inscri|inscrev|cadastr|iscri/i;

/** Letters by e-mail, for which nobody opens an account */
const LETTERS = /newsletter|subscri|mailing[-_\s]?list|e?-?mail[-_\s]?(?:sign[-_\s]?up|alert|updates)|be\s+notified/i;

/** Words of the text of a button: "Sign Up", "Sign Up for free" */
const BUTTON_WORDS = 5;

/** This many links to parts of the page in one box are its table of contents */
const CONTENTS_LINKS = 3;

/**
 * Whether a link is an entry of the page's table of contents: "Create Account"
 * there is a step of the guide, not a button. It leads to a heading; where a
 * script writes the text, the heading is not in the HTML, and the link stands
 * among others whose `#check-inbox` is their own "Check Inbox".
 */
function isContentsEntry($: CheerioAPI, el: Element): boolean {
  const fragmentOf = (link: Element): string => ($(link).attr('href') ?? '').replace(/^(?!#).*/, '').slice(1);
  const id = fragmentOf(el);
  if (id === '') return false;
  const target = $('[id]').filter((_, part) => part.attribs.id === id);
  if (target.length > 0) return target.closest('h1, h2, h3, h4, h5, h6').length > 0;
  const spelled = (link: Element): boolean => fragmentOf(link) !== '' && fragmentOf(link) === $(link).text().trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-');
  return spelled(el) && $(el).closest('ul, ol, nav, div').find('a[href^="#"]').toArray().filter(spelled).length >= CONTENTS_LINKS;
}

/** The classes a blog system gives a post by its categories and tags: `tag-peer-review` */
const TERM_CLASS = /^(?:tag|category)-/i;

/** A caption under a picture, the praise a company chose to show, and the note that comments are closed */
const OWN_WORDS_CLASS = /^(?:image|photo|picture|testimonial)s?[-_]|^(?:comments?-(?:off|closed)|no-?comments)/i;

/** A count that says nobody wrote anything */
const NO_REPLIES = /^(?:0|(?:no|0|zero)\s+(?:comments?|reviews?|replies)(?:\s+yet)?|(?:hiç\s+)?yorum\s+yok)$/i;

/**
 * Whether an element with "comment" or "review" in its class is where visitors
 * write or read them. Code on show, a drawn icon (`<i class="fa-comments">`) and a
 * post whose classes name its subjects are not.
 */
function namesReplies($: CheerioAPI, el: Element, word: string): boolean {
  if ($(el).closest('pre, code, svg').length > 0) return false;
  if (/^(?:i|span)$/.test(el.name) && $(el).children().length === 0 && $(el).text().trim() === '') return false;
  const text = $(el).text().replace(/\s+/g, ' ').trim();
  if (NO_REPLIES.test(text)) return false;
  // Comments are closed and nobody wrote one; stars without a word are drawn for a template
  if (CLOSED.test(text) && $(el).find('li, article').length === 0) return false;
  if (word === 'review' && !/\p{L}/u.test(text)) return false;
  const names = ($(el).attr('class') ?? '').split(/\s+/);
  if (names.includes('hentry') || names.includes('status-publish')) return false;
  return names.some((name) => name.toLowerCase().includes(word) && !TERM_CLASS.test(name) && !OWN_WORDS_CLASS.test(name));
}

/** What a site may show of a shop or of accounts, each a fact of its own */
type Evidence = 'cart' | 'checkout' | 'payment button' | 'purchase button' | 'product price' | 'product offer' | 'sign-in' | 'registration' | 'visitor replies';

const SHOP: readonly Evidence[] = ['cart', 'checkout', 'payment button', 'purchase button', 'product price', 'product offer'];
const ACCOUNTS: readonly Evidence[] = ['registration', 'sign-in'];

/** The price of the product a page shares */
const PRICE_OF_PAGE = 'meta[property="product:price:amount" i], meta[property="og:price:amount" i]';

/** An amount of money: "$29.99", "1.299,90 TL" */
const PRICE = /(?:[$€£¥₺]|\b(?:USD|EUR|GBP|TRY|TL)\b)\s*\d|\d[\d.,]*\s*(?:[$€£¥₺]|(?:USD|EUR|GBP|TRY|TL|kr)(?!\p{L}))/iu;

const REGISTERS = /regist|sign[-\s]?up|create\s+(?:an?\s+)?account|join|enrol|\büye\s*ol|kay[ıi]t\s*ol|inscri|inscrev|cadastr|iscri/i;

/**
 * What the page shows of a shop, of accounts or of what visitors write. One
 * such thing proves nothing: a town's guide draws a basket beside its markets.
 * A part of a shop counts where it says something or shows a price, and not for
 * an icon's class.
 */
function evidenceOf(context: AuditContext): Evidence[] {
  const { $ } = context;
  // A book sold in another shop, a webinar on another service: the terms are theirs
  const elsewhere = (el: Element): boolean => leadsToAnotherSite(context, $(el).closest('a[href]').attr('href') ?? '');
  // "Sign up" beside one email field subscribes to a newsletter: no account, no terms
  const subscribes = (el: Element): boolean =>
    LETTERS.test(`${$(el).attr('class') ?? ''} ${$(el).attr('id') ?? ''} ${$(el).is('a, button') ? `${$(el).attr('href') ?? ''} ${$(el).text()}` : ''}`) ||
    $(el).closest('form, [class*="newsletter" i], [id*="newsletter" i]').toArray().some((box) => $(box).is('[class*="newsletter" i], [id*="newsletter" i]') || ($(box).find('input[type="email"]').length > 0 && $(box).find('input[type="password"]').length === 0));
  // Who signs in to reply has an account of the comment system
  const own = (el: Element): boolean => !subscribes(el) && !elsewhere(el) && $(el).closest(`pre, code, svg, ${REPLIES}`).length === 0;
  const said = (el: Element): string => `${$(el).text()} ${$(el).attr('aria-label') ?? ''} ${$(el).attr('title') ?? ''} ${$(el).attr('value') ?? ''} ${$(el).closest('a').attr('href') ?? ''} ${$(el).attr('action') ?? ''}`.replace(/\s+/g, ' ');
  const isButton = (el: Element): boolean => $(el).is('a, button, input[type="submit"], [role="button"]');
  /** A control, or a box with one in it, whose words or address say what its class does */
  const works = (el: Element, words: RegExp): boolean =>
    isButton(el) ? words.test(said(el)) : ($(el).closest('a, button').toArray() as Element[]).concat($(el).find('a, button, input[type="submit"]').toArray() as Element[]).some((control) => words.test(said(control)));
  const shop = (word: string): Element[] => shopParts($, word).filter(own);
  const buttons = (words: RegExp): boolean =>
    ($('a[href], button, input[type="submit"]').toArray() as Element[]).some((el) => own(el) && words.test($(el).text().trim() || ($(el).attr('value') ?? '')) && !isLongLink(el) && !isContentsEntry($, el));
  // "Do You Live in Springfield? Sign Up for Free Testing" is a headline, not a button
  const isLongLink = (el: Element): boolean => el.name === 'a' && $(el).text().trim().split(/\s+/).length > BUTTON_WORDS;
  const named = (word: string): Element[] => namedWith($, word).filter((el) => own(el) && !isLongLink(el) && !isContentsEntry($, el));
  const forms = (selector: string): boolean => ($(selector).toArray() as Element[]).some((el) => own(el));

  const shows: Record<Evidence, () => boolean> = {
    cart: () => shop('cart').concat(shop('basket')).some((el) => works(el, CART_WORDS)) || ($('a[href]').toArray() as Element[]).some((el) => own(el) && CART_ADDRESS.test(pathIn(context, el))),
    checkout: () => shop('checkout').some((el) => works(el, CART_WORDS)) || $('form[action*="checkout"]').length > 0 || ($('a[href]').toArray() as Element[]).some((el) => own(el) && /\/(?:checkout|odeme|kasse)\/?$/i.test(pathIn(context, el))),
    // The wallets of Shopify's checkout. A card service's script alone takes donations and members' fees as well
    'payment button': () => $('script[src*="/shopify_pay/"], script[src*="/accelerated-checkout"], shop-pay-button, shopify-accelerated-checkout, shopify-accelerated-checkout-cart').length > 0,
    'purchase button': () => [...shop('add-to-cart'), ...shop('buy-now')].some((el) => works(el, CART_WORDS)) || buttons(/^(?:add\s+to\s+(?:cart|basket|bag)|buy\s+now|(?:hemen\s+|şimdi\s+)?sat[ıi]n\s+al|sepete\s+ekle|in\s+den\s+warenkorb|ajouter\s+au\s+panier|a(?:ñ|n)adir\s+al\s+carrito|aggiungi\s+al\s+carrello|in\s+winkelwagen)$/i),
    'product price': () => shop('product-price').concat($('[itemprop="price"]').toArray() as Element[]).some((el) => PRICE.test($(el).text()) || /\d/.test($(el).attr('content') ?? '')) || /\d/.test($(PRICE_OF_PAGE).attr('content') ?? ''),
    'product offer': () => {
      const types = extractJsonLdScripts($).flatMap((script) => extractTypedItems(script)).map(({ type }) => type);
      return types.some((type) => type === 'Product' || type === 'ProductGroup') && types.some((type) => type === 'Offer' || type === 'AggregateOffer');
    },
    registration: () =>
      [...named('signup'), ...named('register')].some((el) => (isButton(el) ? REGISTERS.test(said(el)) : $(el).find('input').length > 0)) ||
      forms('form[action*="signup"], form[action*="sign-up"], form[action*="register"]') ||
      ($('a[href]').toArray() as Element[]).some((el) => own(el) && /\/(?:signup|sign-up|register|registration|kayit|kayit-ol|uye-ol|registrieren|inscription|registro)\/?$/i.test(pathIn(context, el))) ||
      buttons(/^(?:sign\s*up|create\s+(?:an?\s+)?account|(?:üye|kay[ıi]t)\s+ol)(?!\p{L})/iu),
    'sign-in': () =>
      named('login').some((el) => (isButton(el) ? ACCOUNT_WORDS.test(said(el)) : $(el).find('input, a, button').length > 0)) ||
      forms('form[action*="login"], form:has(input[type="password"])') ||
      buttons(/^(?:log\s*in|sign\s*in|(?:üye\s+)?giriş(?:i|\s+yap)?|anmelden|einloggen|connexion|iniciar\s+sesi(?:ó|o)n|accedi|inloggen)$/i),
    'visitor replies': () =>
      ['comment', 'review'].some((word) => namedWith($, word).some((el) => !subscribes(el) && namesReplies($, el, word))) || $('form[action*="comment"], textarea[name*="comment"]').length > 0,
  };
  return (Object.keys(shows) as Evidence[]).filter((kind) => shows[kind]());
}

/** The address of a cart: `/cart`, `/sepet`, `/en/basket` */
const CART_ADDRESS = /\/(?:cart|basket|shopping-?(?:cart|bag)|sepet(?:im)?|warenkorb|panier|carrito|carrello|carrinho|winkelwagen)\/?$/i;

function pathIn(context: AuditContext, el: Element): string {
  const href = context.$(el).attr('href') ?? '';
  return URL.canParse(href, baseUrlOf(context)) ? new URL(href, baseUrlOf(context)).pathname : '';
}

/** What kind of site asks for terms, by two facts that do not follow from each other; null where the page does not show them */
function siteTypeOf(evidence: readonly Evidence[]): string | null {
  if (evidence.length < 2) return null;
  if (evidence.some((kind) => SHOP.includes(kind))) return 'e-commerce';
  // Whoever may reply on a blog may sign in there as well, which its owner does too: replies need a registration
  if (ACCOUNTS.every((kind) => evidence.includes(kind))) return 'SaaS/membership';
  return evidence.includes('registration') ? 'user-generated content' : null;
}
