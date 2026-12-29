import type { AuditContext, RuleResult } from '../../types.js';
import { defineRule, notMeasured } from '../define-rule.js';
import { CONTACT_LINK_TEXT, everyLanguage } from '../local-phrases.js';
import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import { leadsToAnotherSite, linksNeedRender, namedWith, REPLIES } from './page-elements.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { isDocumentationUrl } from '../content/page-kind.js';
import { bodyText as visibleBodyText } from '../content/utils/visible-text.js';

/**
 * Contact page detection patterns
 */
const CONTACT_PATTERNS = {
  // Link text patterns (case insensitive)
  linkText: [
    /^contact\s*us$/i,
    /^contact$/i,
    /^get\s+in\s+touch$/i,
    /^reach\s+(out|us)$/i,
    /^support$/i,
    /^help$/i,
    ...everyLanguage(CONTACT_LINK_TEXT),
  ],
  // URL path patterns
  urlPaths: [
    /\/contact[-_]?us\/?$/i,
    /\/contact\/?$/i,
    /\/get[-_]?in[-_]?touch\/?$/i,
    /\/reach[-_]?us\/?$/i,
    /\/(?:iletisim|bize-ulasin|kontakt|contactez-nous|contacto|contato|contatti)\/?$/i,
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
    // Cloudflare rewrites an address in the served HTML, and its script turns it back for a reader
    selector: 'a[href^="mailto:"], a[href*="/cdn-cgi/l/email-protection"], .__cf_email__, [data-cfemail]',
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
      const text = $(el).text().trim();

      // The contact page of a partner or an app's maker does not reach the owner of this site
      if (leadsToAnotherSite(context, href)) return;

      // Check link text
      for (const pattern of CONTACT_PATTERNS.linkText) {
        if (pattern.test(text)) {
          const location = detectLocation($, el);
          foundLinks.push({ href, text: text.slice(0, 50), location });
          return;
        }
      }

      // Check URL path
      for (const pattern of CONTACT_PATTERNS.urlPaths) {
        if (pattern.test(href)) {
          const location = detectLocation($, el);
          foundLinks.push({ href, text: text.slice(0, 50) || 'Contact', location });
          return;
        }
      }
    });

    // Check for contact methods on current page
    // Email
    if ($(CONTACT_METHODS.email.selector).length > 0) {
      foundMethods.push('email');
    } else {
      const bodyText = visibleBodyText($);
      if (CONTACT_METHODS.email.pattern.test(bodyText)) {
        foundMethods.push('email (visible)');
      }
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
    if ($(CONTACT_METHODS.form.selector).not(REPLIES).toArray().some((form) => $(form).closest(REPLIES).length === 0)) {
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

    if (linksNeedRender(context)) {
      return notMeasured(
        'eeat-contact-page',
        'This page is built by a script and was not rendered, so whether it links a contact page is not known; rerun with --render',
        { hasContactPage: false },
        'needs-render'
      );
    }

    if (methodCount === 1) {
      return {
        ruleId: 'eeat-contact-page',
        status: 'warn',
        score: 50,
        message: `Only 1 contact method found (${foundMethods[0]}) - add more for better trust signals`,
        details: {
          hasContactPage: false,
          contactMethods: foundMethods,
          recommendation: 'Link your contact page from this page; if the site has none, add one with multiple ways to reach you: email, phone, form, and/or physical address',
        },
      };
    }

    return {
      ruleId: 'eeat-contact-page',
      status: 'warn',
      score: 50,
      message: 'This page links no contact page and shows no contact method - important for trust',
      details: {
        hasContactPage: false,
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
