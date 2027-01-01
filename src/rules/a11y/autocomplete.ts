import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { agree, counted } from '../count.js';
import { inTemplate } from '../../crawler/image-source.js';
import { withStreamedParts } from '../../pages/streamed.js';
import { foldAccents } from '../eeat/fold-accents.js';
import { NOT_DRAWN } from './visible-text.js';

/** The token for a fax number: the kind of line, then the number (HTML Standard, "Autofill") */
const FAX = 'fax tel';

const EXPECTED: Record<string, string> = {
  email: 'email',
  tel: 'tel',
};

/**
 * The token a sign-in form gives the box for the account, which is an address
 * on most sites: password managers read it, and `email` in its place can stop
 * them (web.dev, "Sign-in form best practices"; HTML Standard, "Autofill").
 */
const ACCOUNT = 'username';

/**
 * Tokens that say what a `type="tel"` box takes where it is not a whole phone
 * number: a code sent by message, a card, or a part of a number. The type is
 * used on such boxes for its number keys. HTML Standard, "Autofill".
 */
const OTHER_NUMBER = /^(?:one-time-code|cc-[a-z-]+|tel-[a-z-]+|postal-code|bday(?:-[a-z]+)?|transaction-amount)$/;

/** Names of boxes for a code or a card: `otp_code[]`, `cc_number`, `cardNumber`, `cvv` */
const CODE_NAME = /(?:^|[-_\s[])(?:otp|cvv\d?|cvc\d?|csc|cc|card[-_\s]?(?:number|no|num)|(?:sms|verification|security|one[-_\s]?time)[-_\s]?code|pin(?:[-_\s]?code)?)(?:$|[-_\s\]\d])/;

/** Whether a `type="tel"` box takes a code or a card number, one digit to a box or whole */
function takesAnotherNumber(attribs: Record<string, string>, tokens: string[]): boolean {
  if (tokens.some((token) => OTHER_NUMBER.test(token))) return true;
  if (attribs['maxlength']?.trim() === '1') return true;
  return [attribs['name'], attribs['id']].some((name) => CODE_NAME.test((name ?? '').replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase()));
}

/** Names of boxes for a fax number, in the languages the forms of the other lists are read in */
const FAX_NAME = /(?:^|[^\p{L}])(?:tele)?(?:fax|faks|telecopie|belgegecer)(?:$|[^\p{L}]|n(?:o|r|um|umber|ummer|umarasi)(?:$|[^\p{L}]))/iu;

/** Names of boxes for a phone number. "Telefax" is none of them */
const PHONE_NAME = /(?:^|[^\p{L}])(?:tel|telefon\p{L}*|telephone|phone|gsm|cep|mobile|mobil)(?:$|[^\p{L}])/iu;

/** What a `type="tel"` box takes, by its name, its label and its example: a fax number, or a phone or a fax number ("Telefon / Faks") */
function faxIn($: CheerioAPI, el: Element): 'fax' | 'either' | null {
  const { name, id, placeholder, 'aria-label': label } = el.attribs;
  const labels = [$(el).closest('label').text(), ...(id ? $('label').toArray().filter((one) => one.attribs['for'] === id).map((one) => $(one).text()) : [])];
  const texts = [name, id, placeholder, label, ...labels].map((text) => foldAccents((text ?? '').replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')).replace(/ı/g, 'i'));
  if (!texts.some((text) => FAX_NAME.test(text))) return null;
  return texts.some((text) => PHONE_NAME.test(text)) ? 'either' : 'fax';
}

/** What to set, by the kinds of field that lack it */
function advice(missing: ReadonlyArray<{ token?: string; either?: true }>): string {
  const parts: string[] = [];
  if (missing.some(({ token, either }) => !token && !either)) {
    parts.push('Set autocomplete="email" on email fields (or "username" where it signs in to an account) and autocomplete="tel" on telephone fields that ask for the visitor\'s own data.');
  }
  if (missing.some(({ token }) => token)) parts.push('Set autocomplete="fax tel" on a field for the visitor\'s own fax number; "tel" alone fills in the phone number.');
  if (missing.some(({ either }) => either)) {
    parts.push('A field for a phone or a fax number takes one token: "tel" where a phone number is what you need, "fax tel" where it is the fax number. A field for each lets the browser fill in both.');
  }
  parts.push("A field for somebody else's address or number needs none.");
  return parts.join(' ');
}

/**
 * Rule: Autocomplete tokens on email and telephone fields
 *
 * A missing or wrong autocomplete token makes the browser offer the wrong
 * saved value. WCAG 1.3.5 asks for it on fields about the visitor; the HTML
 * does not say whose address a field takes, so the message does. Other input types are left to form-label checks,
 * and so is a tel box for a code or a card number, which takes the type for its number keys.
 */
export const autocompleteRule = defineRule({
  id: 'a11y-autocomplete',
  name: 'Autocomplete Tokens',
  description: 'Checks that email and tel inputs set the matching autocomplete token',
  category: 'a11y',
  weight: 3,
  run: (context: AuditContext) => {
    const missing: Array<{ type: string; name?: string; token?: string; either?: true }> = [];

    const $ = withStreamedParts(context.$);
    $('input[type="email"], input[type="tel"]').each((_, el) => {
      const node = $(el);
      const type = (node.attr('type') || '').toLowerCase();
      const expected = EXPECTED[type];
      if (!expected) return;
      const tokens = (node.attr('autocomplete') || '').toLowerCase().split(/\s+/).filter(Boolean);
      if (tokens.includes(expected) || (type === 'email' && tokens.includes(ACCOUNT))) return;
      // A trap for bots, off the page, is filled by no visitor's browser
      if (node.closest(NOT_DRAWN).length > 0 || inTemplate(el)) return;
      if (type === 'tel' && takesAnotherNumber(el.attribs, tokens)) return;
      const fax = type === 'tel' ? faxIn($, el) : null;
      missing.push({ type, ...(node.attr('name') ? { name: node.attr('name') } : {}), ...(fax === 'fax' && { token: FAX }), ...(fax === 'either' && { either: true as const }) });
    });

    if (missing.length === 0) {
      return pass('a11y-autocomplete', 'Inputs of type email and tel set autocomplete, or the page has none', {
        missing: [],
      });
    }

    const withFax = missing.filter(({ token, either }) => token || either).length;
    const kind = withFax === 0 ? 'email or telephone input' : withFax === missing.length && missing.every(({ token }) => token) ? 'fax number input' : 'email, telephone or fax input';
    return warn(
      'a11y-autocomplete',
      `${counted(missing.length, kind)} ${agree(missing.length, 'is', 'are')} missing the matching autocomplete token, needed where ${agree(missing.length, 'it asks', 'they ask')} for the visitor's own data`,
      {
        missing,
        recommendation: advice(missing),
      }
    );
  },
});
