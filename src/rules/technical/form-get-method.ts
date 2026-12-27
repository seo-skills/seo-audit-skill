import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';
import { agree, counted } from '../count.js';

/** Fields whose value must not end up in a URL, a server log or a referrer */
const PRIVATE_FIELD =
  'input[type="password" i], input[type="email" i], input[type="tel" i], input[autocomplete^="cc-" i], ' +
  'input[name="email" i], input[name="password" i], input[name="phone" i]';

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

    const getFormActions: string[] = [];

    $('form').each((_, form) => {
      // A form with no method and no action is usually sent by a script
      const written = $(form).attr('method') !== undefined || $(form).attr('action') !== undefined;
      const method = ($(form).attr('method') ?? 'get').trim().toLowerCase();
      if (written && method !== 'post' && method !== 'dialog' && $(form).find(PRIVATE_FIELD).length > 0) {
        const action = ($(form).attr('action') ?? '').trim();
        getFormActions.push(action || '(current URL)');
      }
    });

    if (getFormActions.length > 0) {
      return warn(
        'technical-form-get-method',
        `${counted(getFormActions.length, 'form')} ${agree(getFormActions.length, 'sends', 'send')} an email address, a phone number or a password with GET, which puts it in the URL`,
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
