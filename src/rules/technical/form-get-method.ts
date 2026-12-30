import type { Cheerio, CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';
import { agree, counted } from '../count.js';

/** Fields whose value must not end up in a URL, a server log or a referrer */
const PRIVATE_FIELD =
  'input[type="password" i], input[type="email" i], input[type="tel" i], input[autocomplete^="cc-" i], ' +
  'input[name="email" i], input[name="password" i], input[name="phone" i]';

/** What sends a form when it is pressed; a `<button>` without a type does */
const SUBMITS = 'button:not([type="button" i]):not([type="reset" i]), input[type="submit" i], input[type="image" i]';

/** Fields of which two or more keep Enter from sending a form without a button (WHATWG HTML, "implicit submission") */
const ONE_LINE_FIELD =
  'input:not([type]), input:is([type="text" i], [type="search" i], [type="tel" i], [type="url" i], [type="email" i], [type="password" i], ' +
  '[type="date" i], [type="month" i], [type="week" i], [type="time" i], [type="datetime-local" i], [type="number" i])';

/** Whether the browser itself can send the form: a visitor has a way to submit it, and nothing in the tag stops it */
function browserCanSend($: CheerioAPI, form: Cheerio<Element>): boolean {
  if (/\breturn\s+false\s*;?\s*$|\bpreventDefault\s*\(/.test(form.attr('onsubmit') ?? '')) return false;
  const id = form.attr('id');
  const button = form.find(SUBMITS).length > 0 || (id !== undefined && $(SUBMITS).toArray().some((el) => $(el).attr('form') === id));
  return button || form.find(ONE_LINE_FIELD).length < 2;
}

/**
 * Rule: Form GET Method
 *
 * GET is the right method for a search or a filter form: the result has a URL
 * to share. A form that asks for a password, an email address or a phone
 * number puts it in the URL when it is sent with GET.
 */
export const formGetMethodRule = defineRule({
  id: 'technical-form-get-method',
  name: 'Form GET Method',
  description:
    'Detects forms that put an email address, a phone number or a password in the URL',
  category: 'technical',
  weight: 4,
  run: async (context: AuditContext) => {
    const { $ } = context;

    if (!$) {
      return notMeasured(
        'technical-form-get-method',
        'Page HTML was not collected; cannot inspect forms'
      );
    }

    // A field without a name is not sent
    const sendsPrivateField = (form: Cheerio<Element>) => form.find(PRIVATE_FIELD).toArray().some((el) => Boolean($(el).attr('name')?.trim()));
    const getFormActions: string[] = [];

    $('form').each((_, form) => {
      // A form with no method and no action, or an empty one, is usually sent by a script
      const written = $(form).attr('method') !== undefined || Boolean($(form).attr('action')?.trim());
      const method = ($(form).attr('method') ?? 'get').trim().toLowerCase();
      if (written && method !== 'post' && method !== 'dialog' && sendsPrivateField($(form)) && browserCanSend($, $(form))) {
        const action = ($(form).attr('action') ?? '').trim();
        getFormActions.push(action || '(current URL)');
      }
    });

    if (getFormActions.length > 0) {
      return warn(
        'technical-form-get-method',
        `${counted(getFormActions.length, 'form')} ${agree(getFormActions.length, 'sends', 'send')} an email address, a phone number or a password with GET unless a script takes over, which puts it in the URL`,
        {
          formCount: getFormActions.length,
          actions: getFormActions,
          fix: 'Set method="post" on the form',
        }
      );
    }

    return pass(
      'technical-form-get-method',
      'No form sends personal data in a URL'
    );
  },
});
