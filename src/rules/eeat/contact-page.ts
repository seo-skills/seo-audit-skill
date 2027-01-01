import type { AuditContext, RuleResult } from '../../types.js';
import { defineRule, notMeasured, pass } from '../define-rule.js';
import { CONTACT_LINK_TEXT, everyLanguage, joinsName, readsAs } from '../local-phrases.js';
import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import { isBotProtection } from '../../pages/bot-protection.js';
import { NOT_THE_SITE, leadsToAnotherSite, linksNeedRender, namedWith, REPLIES } from './page-elements.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { isVisitorUrl } from '../visitor-url.js';
import { isDocumentationUrl } from '../content/page-kind.js';
import { linkName } from '../a11y/visible-text.js';
import { foldHref } from './fold-accents.js';
import { asksForSupport, isAskingLink, leadsToHelpCenter } from './help-link.js';
import { missingLink, soughtPage } from './missing-link.js';
import { bodyText as visibleBodyText } from '../content/utils/visible-text.js';

/** What a contact page is called, and nothing else on a site */
const CONTACT_NAMES = [/^contact(?:\s*us)?$/i, ...everyLanguage(CONTACT_LINK_TEXT)];

/**
 * Contact page detection patterns
 */
const CONTACT_PATTERNS = {
  // Link text patterns (case insensitive)
  linkText: [
    ...CONTACT_NAMES,
    /^contact\s+(?:sales|support|the\s+(?:team|eu))$/i,
    /^get\s+in\s+touch$/i,
    /^reach\s+(out|us)$/i,
    /^support$/i,
    /^help$/i,
  ],
  // URL path patterns
  urlPaths: [
    // A section of contact pages (`/contact/sales`) and a page per language
    // (`/contact-en`) too, but no `/contact-lenses`
    /\/contact(?:[-_]?us|[-_](?:form|info|page|sales|support|team|eu|[a-z]{2})(?:[-_][a-z]{2})?)?\/?$/i,
    /^(?:https?:\/\/[^/]+)?(?:\/[a-z]{2}(?:[-_][a-z]{2,4})?)?\/contact(?:[-_]us)?\/[^/]+\/?$/i,
    /\/get[-_]?in[-_]?touch\/?$/i,
    /\/reach[-_]?us\/?$/i,
    /\/iletisim(?:-(?:formu|bilgileri|bilgilerimiz|sayfasi|\d+))?\/?$/i,
    /\/(?:bize-ulasin|kontakt|contatto|contactez-nous|contacto|contato|contatti)\/?$/i,
    /\/support\/?$/i,
    /\/help\/?$/i,
  ],
};

/**
 * Contact method detection patterns
 */
const CONTACT_METHODS = {
  email: {
    pattern: /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/,
    // Written for people and not for robots: "mail [at] example.com", "jane (at) example (dot) com"
    obfuscated: /(?<![a-z0-9._%+-])[a-z0-9._%+-]+\s*(?:\[at\]|\(at\)|\{at\})\s*[a-z0-9-]+(?:(?:\.|\s*(?:\[dot\]|\(dot\))\s*)[a-z0-9-]+)*(?:\.|\s*(?:\[dot\]|\(dot\))\s*)[a-z]{2,}/gi,
    // Cloudflare rewrites an address in the served HTML, and its script turns it back for a reader
    selector: 'a[href^="mailto:"], a[href*="/cdn-cgi/l/email-protection"], .__cf_email__, [data-cfemail]',
  },
  // The number of the site; `wa.me/?text=` shares the page with a friend
  whatsapp: {
    selector: 'a[href]',
    pattern: /^(?:https?:)?\/\/(?:wa\.me\/\+?\d{6,}|(?:api|web)\.whatsapp\.com\/send\/?\?(?:[^#]*&)?phone=(?:\+|%2B)?\d{6,})/i,
  },
  phone: {
    // Written as a number to call: in groups, with a `+`, or after a word that
    // says so. Ten digits in a row are a timestamp or a byte count, and digits
    // after a point are a price ($0.0000133334)
    pattern: new RegExp(
      [
        /(?<![\d.,$€£-])(?:\+?\d{1,3}[-.\s]?|0)?(?:\(\d{3}\)\s?|\d{3}[-.\s])\d{3}[-.\s]?\d{4}(?![\d.,-]*\d)/.source,
        /(?<![\d.])\+[1-9]\d{0,2}[-.\s()\d]{6,16}\d/.source,
        /(?:\b(?:tel|phone|telephone|telefon|call|mobile|fax)\b\.?)\s*(?:us|number|no\.?)?\s*:?\s*(?:at\s+)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}(?!\d)/.source,
      ].join('|'),
      'i'
    ),
    selector: 'a[href^="tel:"]',
  },
  form: {
    // A text box alone is a chat or a prompt; a message to answer comes with a name or an address
    selector: 'form[action*="contact"], form[id*="contact"], form[class*="contact"], form:has(textarea):has(input:not([type]), input[type="text" i], input[type="email" i], input[type="tel" i])',
  },
  address: {
    // Schema.org PostalAddress
    selector: '[itemtype*="PostalAddress"], [itemprop="address"]',
  },
  chat: {
    words: ['intercom', 'zendesk', 'crisp', 'drift'],
    // `chat` alone names a chat log, a drawing of one or an AI prompt as often as a way to reach the owner
    name: /(?:live|support|help|customer|online)[-_]?chat|chat[-_]?(?:widget|bubble|launcher|button|btn|support|with[-_]?us|icon|popup|box)(?![a-z])/i,
  },
};

/** A payment form has a name and an address too, and a card's number */
const PAYMENT_FIELD =
  'input[autocomplete^="cc-" i], input[name*="cardnumber" i], input[name*="card_number" i], input[name*="card-number" i], input[id*="cardnumber" i], input[name*="cvv" i], input[name*="cvc" i]';

/** An example address in a developer's code reaches no one */
const IN_CODE = 'pre, code, samp, kbd';

/** Whether a link's text names the contact page: alone, or beside another page ("About/Contact", "Hilfe & Kontakt", "Mentions légales et contact") */
function namesContact(text: string, names: readonly RegExp[] = CONTACT_PATTERNS.linkText): boolean {
  return readsAs(text, names) || joinsName(text, CONTACT_NAMES);
}

/** Whether an address is the contact page's, by its path */
const isContactAddress = (href: string): boolean => {
  const path = foldHref(href).replace(/[?#].*$/, '');
  return CONTACT_PATTERNS.urlPaths.some((pattern) => pattern.test(path));
};

const CONTACT = soughtPage({
  what: 'contact page',
  named: (text, href) => (namesContact(text, CONTACT_NAMES) || isContactAddress(href)) && !asksForSupport(text, href),
  near: /(?<!\p{L})(?:contact(?:s|[-\s]?us)?|kontakt\p{L}*|contatt\p{L}|contato|contacto|contactez|kapcsolat|[ıi]let[ıi]s[ıi]m\p{L}*|b[ıi]ze\s+(?:ulas|yaz)\p{L}*|get\s+in\s+touch|reach\s+us|customer\s+(?:care|service|support))(?!\p{L})|^(?:(?:get|online|technical|product|buscar|teknik|musteri)\s*)?(?:help|support|helpdesk|destek|yard[ıi]m|hilfe|aide|ayuda|ajuda|soporte|suporte|assistenza)(?:\s*(?:cent(?:er|re)|desk|hub|portal|page|plans?|merkez[ıi]|ve|and|&)(?:\s+\p{L}+)?)?$/iu,
  // A faculty of communication, a tool that helps, and a link that asks for money
  not: (text, href) => asksForSupport(text, href) || /(?<!\p{L})(?:fakult\p{L}*|faculty|bolum\p{L}*|lens(?:es)?|helper|hack\p{L}*|yatırım\p{L}*|sosyal)(?!\p{L})/iu.test(text),
});

/**
 * Looks for a contact page that offers more than one way to get in touch
 *
 * A contact page with multiple ways to reach the business builds trust.
 * It shows transparency and accessibility, key E-E-A-T signals.
 */
export const contactPageRule = defineRule({
  id: 'eeat-contact-page',
  name: 'Contact Page',
  description: 'Looks for a contact page that offers more than one way to get in touch',
  category: 'eeat',
  weight: 8,

  run(context: AuditContext): RuleResult {
    const { $ } = context;
    const foundLinks: Array<{ href: string; text: string; location: string }> = [];
    const foundMethods: string[] = [];

    // Check for contact page links
    $('a[href]').each((_, el) => {
      const href = $(el).attr('href') || '';
      // An icon says what it leads to in its alt text or its label
      const text = linkName($, el).replace(/\s+/g, ' ').trim();

      // The contact page of a partner or an app's maker does not reach the owner of this site
      if (leadsToAnotherSite(context, href)) return;

      if (namesContact(text) || namesContact($(el).text().replace(/\s+/g, ' ').trim()) || isContactAddress(href) || leadsToHelpCenter(context, text, href)) {
        // "Support" beside "Support our newsroom", with the same address, takes donations
        if (isAskingLink(context, text, href, namesContact(text, CONTACT_NAMES))) return;
        foundLinks.push({ href, text: text.slice(0, 50) || 'Contact', location: detectLocation($, el) });
      }
    });

    // Check for contact methods on current page
    // Email
    if ($(CONTACT_METHODS.email.selector).toArray().some((el) => $(el).closest(IN_CODE).length === 0)) {
      foundMethods.push('email');
    } else {
      const inCode = $(IN_CODE).text();
      const shown = visibleBodyText($);
      const addresses = [...(shown.match(new RegExp(CONTACT_METHODS.email.pattern, 'g')) ?? []), ...(shown.match(CONTACT_METHODS.email.obfuscated) ?? [])];
      if (addresses.some((address) => !inCode.includes(address))) {
        foundMethods.push('email (visible)');
      }
    }

    if ($(CONTACT_METHODS.whatsapp.selector).toArray().some((el) => CONTACT_METHODS.whatsapp.pattern.test($(el).attr('href')?.trim() ?? ''))) {
      foundMethods.push('WhatsApp');
    }

    // Phone
    if ($(CONTACT_METHODS.phone.selector).length > 0) {
      foundMethods.push('phone');
    } else if (!isDocumentationUrl(finalUrlOf(context))) {
      // In a developer's documentation a number shows how one is written
      const bodyText = visibleBodyText($);
      if (CONTACT_METHODS.phone.pattern.test(bodyText)) {
        foundMethods.push('phone (visible)');
      }
    }

    // Form
    // A comment or a review is written in a form with a text box too
    if ($(CONTACT_METHODS.form.selector).not(REPLIES).toArray().some((form) => $(form).closest(REPLIES).length === 0 && $(form).find(PAYMENT_FIELD).length === 0)) {
      foundMethods.push('contact form');
    }

    // Address
    if ($(CONTACT_METHODS.address.selector).length > 0) {
      foundMethods.push('address (structured)');
    }

    // Live chat
    if (CONTACT_METHODS.chat.words.some((word) => namedWith($, word).length > 0) || (['class', 'id'] as const).some((attribute) => namedWith($, 'chat', attribute).concat($(`[${attribute}*="livechat" i]`).toArray() as Element[]).some((el) => CONTACT_METHODS.chat.name.test($(el).attr(attribute) ?? '')))) {
      foundMethods.push('live chat');
    }

    // Check Schema.org ContactPoint
    const hasSchemaContact = $('script[type="application/ld+json"]').filter((_, el) => {
      const content = $(el).html() || '';
      return /ContactPoint|contactPoint/i.test(content);
    }).length > 0;

    if (hasSchemaContact) {
      foundMethods.push('Schema.org ContactPoint');
    }

    const hasContactPage = foundLinks.length > 0;
    const methodCount = foundMethods.length;

    if (hasContactPage && methodCount >= 2) {
      return {
        ruleId: 'eeat-contact-page',
        status: 'pass',
        score: 100,
        message: `Contact page found with ${methodCount} contact methods`,
        details: {
          hasContactPage: true,
          contactMethods: foundMethods,
          links: foundLinks.slice(0, 3),
        },
      };
    }

    if (hasContactPage || methodCount >= 2) {
      return {
        ruleId: 'eeat-contact-page',
        status: 'pass',
        score: 100,
        message: hasContactPage
          ? `Contact page found${methodCount > 0 ? ` (${methodCount} contact method${methodCount > 1 ? 's' : ''} visible)` : ''}`
          : `${methodCount} contact methods found on page`,
        details: {
          hasContactPage,
          contactMethods: foundMethods,
          links: foundLinks.slice(0, 3),
        },
      };
    }

    if (isBotProtection(context)) {
      return notMeasured('eeat-contact-page', NOT_THE_SITE, { hasContactPage: false }, 'could-not-verify');
    }

    if (linksNeedRender(context)) {
      return notMeasured(
        'eeat-contact-page',
        'This page is built by a script and was not rendered, so whether it links a contact page is not known; rerun with --render',
        { hasContactPage: false },
        'needs-render'
      );
    }

    // On the contact page itself there is no such link to add
    if (isContactAddress(finalUrlOf(context))) {
      if (methodCount === 1) return pass('eeat-contact-page', `This is the contact page, with 1 contact method (${foundMethods[0]})`, { hasContactPage: true, contactMethods: foundMethods, links: [] });
      return {
        ruleId: 'eeat-contact-page',
        status: 'warn',
        score: 50,
        message: 'This looks like the contact page, and its HTML shows no contact method',
        details: {
          hasContactPage: true,
          contactMethods: [],
          recommendation: 'Write the ways to reach you on this page as text or links: email, phone, a form, a physical address',
        },
      };
    }

    // "Support" on a button opens a menu as often. A script's button may lead there for a visitor; nobody else can follow it
    const button = $('[role="link"], button, a:not([href])').toArray().find((el) => namesContact($(el).text().replace(/\s+/g, ' ').trim(), CONTACT_NAMES));
    if (button) {
      return {
        ruleId: 'eeat-contact-page',
        status: 'warn',
        score: 50,
        message: 'The contact entry on this page is no link: it has no address a crawler or a new tab can follow',
        details: {
          hasContactPage: false,
          contactMethods: foundMethods,
          entry: $(button).text().replace(/\s+/g, ' ').trim().slice(0, 50),
          recommendation: 'Make the contact entry a link (<a href>) to your contact page',
        },
      };
    }

    if (isVisitorUrl(finalUrlOf(context))) {
      return notMeasured('eeat-contact-page', "Not judged: a visitor's own page, such as a sign-in or a basket, is kept to its form", { hasContactPage: false, contactMethods: foundMethods }, 'not-applicable');
    }

    const missing = missingLink(context, CONTACT);
    if (missing.settled) {
      return notMeasured('eeat-contact-page', missing.message, undefined, 'not-applicable');
    }

    if (methodCount === 1) {
      return {
        ruleId: 'eeat-contact-page',
        status: 'warn',
        score: 50,
        message: `${missing.message}. The one way found to reach you here is ${foundMethods[0]}`,
        details: {
          hasContactPage: false,
          ...missing.details,
          contactMethods: foundMethods,
          recommendation: 'Link your contact page from this page; if the site has none, add one with multiple ways to reach you: email, phone, form, and/or physical address',
        },
      };
    }

    return {
      ruleId: 'eeat-contact-page',
      status: 'warn',
      score: 50,
      message: `${missing.message}. No other way to reach you was found here`,
      details: {
        hasContactPage: false,
        ...missing.details,
        contactMethods: [],
        recommendation: 'Link your contact page from this page; if the site has none, add one with multiple ways to reach you: email, phone, contact form, and physical address',
      },
    };
  },
});

/**
 * Detect element location
 */
function detectLocation($: CheerioAPI, el: Element): string {
  const parents = $(el).parents();

  for (let i = 0; i < parents.length; i++) {
    const parent = parents.eq(i);
    const tagName = parent.prop('tagName')?.toLowerCase() || '';
    const className = parent.attr('class')?.toLowerCase() || '';
    const id = parent.attr('id')?.toLowerCase() || '';
    const role = parent.attr('role')?.toLowerCase() || '';

    if (tagName === 'nav' || role === 'navigation' || className.includes('nav') || id.includes('nav')) {
      return 'navigation';
    }

    if (tagName === 'header' || role === 'banner' || className.includes('header') || id.includes('header')) {
      return 'header';
    }

    if (tagName === 'footer' || role === 'contentinfo' || className.includes('footer') || id.includes('footer')) {
      return 'footer';
    }
  }

  return 'body';
}
