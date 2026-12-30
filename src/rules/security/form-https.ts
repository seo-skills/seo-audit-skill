import type { Element } from 'domhandler';
import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail } from '../define-rule.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { isAuditedLocalServer, notToldFromLoopback } from '../loopback.js';
import { agree, counted, every } from '../count.js';

interface InsecureForm {
  /** Form action URL */
  action: string;
  /** HTTP method */
  method: string;
  /** Form id attribute */
  id: string;
  /** Form name attribute */
  name: string;
  /** The submit button whose `formaction` this is; absent for the form's own action */
  button?: string;
}

/**
 * Rule: Form HTTPS
 *
 * Flags forms that submit to an insecure http:// URL, where the data travels unencrypted.
 * POST forms with HTTP actions are critical security issues. A submit button's
 * `formaction` is where the form goes when that button sends it.
 */
export const formHttpsRule = defineRule({
  id: 'security-form-https',
  name: 'Form HTTPS',
  description: 'Flags forms that submit to an insecure http:// URL',
  category: 'security',
  weight: 5,
  run: (context: AuditContext) => {
    const { $ } = context;
    // The protocol the page was served over, after redirects
    const url = finalUrlOf(context);
    const isHttpsPage = url.startsWith('https://');

    const forms = $('form');
    if (forms.length === 0) {
      return pass('security-form-https', 'No forms found on page', { formCount: 0 });
    }

    const insecureForms: InsecureForm[] = [];
    // A form is one finding, however many of its buttons go elsewhere
    const formsFound = new Set<unknown>();
    let toItself = 0;

    /** Lists where a form goes when it goes to an http:// URL written out in full; a relative one follows the page */
    const check = (form: Element, action: string, method: string, button?: string): void => {
      if (!/^http:\/\//i.test(action)) return;
      // A development server that writes its own address in full
      if (URL.canParse(action) && isAuditedLocalServer(new URL(action), context)) {
        toItself++;
        return;
      }
      formsFound.add(form);
      insecureForms.push({
        action,
        method: method.toLowerCase(),
        id: $(form).attr('id') || '',
        name: $(form).attr('name') || '',
        ...(button !== undefined && { button }),
      });
    };

    forms.each((_, el) => {
      check(el, ($(el).attr('action') ?? '').trim(), $(el).attr('method') || 'get');
    });

    // The address on a submit button takes the place of the form's own (HTML,
    // "form submission algorithm"), and so does its method
    $('button[formaction], input[formaction]').each((_, el) => {
      const submitter = $(el);
      const type = (submitter.attr('type') ?? (el.tagName === 'button' ? 'submit' : 'text')).toLowerCase();
      if (type !== 'submit' && !(el.tagName === 'input' && type === 'image')) return;
      const owner = submitter.attr('form');
      const form = (owner === undefined ? submitter.closest('form').get(0) : forms.toArray().find((one) => one.attribs['id'] === owner)) as Element | undefined;
      const method = submitter.attr('formmethod') || (form && $(form).attr('method')) || 'get';
      if (!form || method.toLowerCase() === 'dialog') return;
      check(form, submitter.attr('formaction')!.trim(), method, submitter.text().trim() || submitter.attr('value') || '');
    });

    const local = toItself > 0 && insecureForms.length === 0 ? notToldFromLoopback('security-form-https', context, 'it cannot show whether forms on the live site are sent over HTTPS') : null;
    if (local) return local;

    if (insecureForms.length === 0) {
      return pass('security-form-https', `${every(forms.length, 'form')} ${agree(forms.length, 'uses', 'use')} secure actions`, {
        formCount: forms.length,
        isHttpsPage,
      });
    }

    // POST forms with insecure actions are more critical
    const hasInsecurePost = insecureForms.some(f => f.method === 'post');

    const message = `${counted(formsFound.size, 'form')} ${agree(formsFound.size, 'submits', 'submit')} to insecure HTTP URLs`;
    const details = {
      insecureForms,
      totalForms: forms.length,
      isHttpsPage,
    };

    return hasInsecurePost
      ? fail('security-form-https', message, details)
      : warn('security-form-https', message, details);
  },
});
