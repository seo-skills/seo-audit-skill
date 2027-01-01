import type { AuditContext, RuleResult } from '../../types.js';
import { defineRule, notMeasured } from '../define-rule.js';
import { TERMS_LINK_TEXT, everyLanguage } from '../local-phrases.js';
import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import { foldAccents, foldHref } from './fold-accents.js';
import { legalHubLink, namesLegalPage } from './legal-link.js';
import { isBotProtection } from '../../pages/bot-protection.js';
import { NOT_THE_SITE, leadsToAnotherSite, linksNeedRender, namedWith, shopParts } from './page-elements.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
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
    'termos-', // Portuguese; the hyphen keeps out words like "termostato"
    'kullanim-kosullari', // Turkish
    'kullanim-sartlari', // Turkish
    'hizmet-sartlari', // Turkish
    'hizmet-kosullari', // Turkish
    'uyelik-sozlesmesi', // Turkish
  ],
  // Words common enough to need reading in their place, see `namesLegalPage`
  words: ['terms', 'tos'],
};

/**
 * Looks for a link to a terms of service page (E-E-A-T trust signal)
 *
 * Terms of service define the rules for using a website or service.
 * They demonstrate professionalism and are especially important for:
 * - E-commerce sites
 * - SaaS applications
 * - User-generated content platforms
 * - Membership/subscription services
 */
export const termsOfServiceRule = defineRule({
  id: 'eeat-terms-of-service',
  name: 'Terms of Service',
  description: 'Checks that a terms of service page is linked',
  category: 'eeat',
  weight: 6,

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

    // Check if site likely needs ToS (e-commerce, SaaS indicators)
    const likelyNeedsToS = detectSiteType(context);

    const hub = likelyNeedsToS ? legalHubLink(context, 'terms') : null;
    if (hub && !hub.empty) {
      return notMeasured(
        'eeat-terms-of-service',
        `No link names terms of service; the footer's "${hub.text}" page may hold them, which this page does not show`,
        { hasTermsOfService: false, siteType: likelyNeedsToS, legalPage: hub.href },
        'could-not-verify'
      );
    }

    if (likelyNeedsToS && isBotProtection(context)) {
      return notMeasured('eeat-terms-of-service', NOT_THE_SITE, { hasTermsOfService: false }, 'could-not-verify');
    }

    if (likelyNeedsToS && linksNeedRender(context)) {
      return notMeasured(
        'eeat-terms-of-service',
        'This page is built by a script and was not rendered, so whether it links terms of service is not known; rerun with --render',
        { hasTermsOfService: false },
        'needs-render'
      );
    }

    if (likelyNeedsToS) {
      return {
        ruleId: 'eeat-terms-of-service',
        status: 'warn',
        score: 50,
        message: hub
          ? `No link names terms of service, and the footer's "${hub.text}" page has none`
          : 'No terms of service link found - recommended for this site type',
        details: {
          hasTermsOfService: false,
          ...(hub && { legalPage: hub.href }),
          siteType: likelyNeedsToS,
          recommendation: 'Add a link to your terms of service on every page, for example in the footer',
        },
      };
    }

    // No ToS link found, but may not be critical
    return {
      ruleId: 'eeat-terms-of-service',
      status: 'pass',
      score: 100,
      message: 'No terms of service link found (may not be required for this site type)',
      details: {
        hasTermsOfService: false,
      },
    };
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

/**
 * Detect if the site likely needs a ToS based on content indicators
 */
function detectSiteType(context: AuditContext): string | null {
  const { $ } = context;
  // A book sold in another shop, a webinar on another service: the terms are theirs
  const elsewhere = (el: Element): boolean => leadsToAnotherSite(context, $(el).closest('a[href]').attr('href') ?? '');
  // "Sign up" beside one email field subscribes to a newsletter: no account, no terms
  const subscribes = (el: Element): boolean =>
    LETTERS.test(`${$(el).attr('class') ?? ''} ${$(el).attr('id') ?? ''} ${$(el).is('a, button') ? `${$(el).attr('href') ?? ''} ${$(el).text()}` : ''}`) ||
    $(el).closest('form, [class*="newsletter" i], [id*="newsletter" i]').toArray().some((box) => $(box).is('[class*="newsletter" i], [id*="newsletter" i]') || ($(box).find('input[type="email"]').length > 0 && $(box).find('input[type="password"]').length === 0));
  // An icon says nothing, and its class is all there is to read
  const says = (el: Element, words: RegExp): boolean => {
    const text = `${$(el).text()} ${$(el).attr('aria-label') ?? ''} ${$(el).attr('title') ?? ''}`;
    return !/\p{L}/u.test(text) || words.test(`${text} ${$(el).attr('href') ?? ''}`);
  };
  // Code on show names its own parts: a highlighter calls a comment in it "token comment"
  const has = (...words: string[]): boolean => words.some((word) => namedWith($, word).some((el) => !subscribes(el) && !elsewhere(el) && $(el).closest('pre, code, svg').length === 0 && (word !== 'register' || ($(el).is('a, button') ? says(el, ACCOUNT_WORDS) : $(el).find('form, input').length > 0))));
  // "Do You Live in Springfield? Sign Up for Free Testing" is a headline, not a button
  const isLongLink = (el: Element): boolean => el.name === 'a' && $(el).text().trim().split(/\s+/).length > BUTTON_WORDS;

  // E-commerce indicators
  if (
    ['cart', 'checkout', 'add-to-cart', 'buy-now', 'product-price'].some((word) => shopParts($, word).some((el) => !subscribes(el) && !elsewhere(el) && (!$(el).is('a, button') || says(el, CART_WORDS)))) ||
    $('form[action*="checkout"], button:contains("Add to Cart"), button:contains("Buy Now")').length > 0
  ) {
    return 'e-commerce';
  }

  // SaaS/login indicators
  if (
    has('login', 'signup', 'register') ||
    $(
      'form[action*="login"], form[action*="signup"], form[action*="register"], button:contains("Sign Up"), button:contains("Log In"), a:contains("Sign Up"), a:contains("Create Account")'
    ).toArray().some((el) => el.type === 'tag' && !subscribes(el) && !elsewhere(el) && !isLongLink(el) && !isContentsEntry($, el))
  ) {
    return 'SaaS/membership';
  }

  // User-generated content indicators
  const holdsReplies = ['comment', 'review'].some((word) => namedWith($, word).some((el) => !subscribes(el) && namesReplies($, el, word)));
  if (holdsReplies || has('user-content') || $('form[action*="comment"], textarea[name*="comment"]').length > 0) {
    return 'user-generated content';
  }

  return null;
}
