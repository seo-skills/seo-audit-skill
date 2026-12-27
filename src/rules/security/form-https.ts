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
}

/**
 * Rule: Form HTTPS
 *
 * Flags forms that submit to an insecure http:// URL, where the data travels unencrypted.
 * POST forms with HTTP actions are critical security issues.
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
    let toItself = 0;

    forms.each((_, el) => {
      const $form = $(el);
      const action = $form.attr('action') || '';
      const method = ($form.attr('method') || 'get').toLowerCase();

      // Empty action means submit to same page (safe if page is HTTPS)
      if (!action || action.startsWith('#') || action.startsWith('/') || action.startsWith('.')) {
        return;
      }

      // Check for explicit http:// actions
      if (action.toLowerCase().startsWith('http://')) {
        // A development server that writes its own address in full
        if (URL.canParse(action) && isAuditedLocalServer(new URL(action), context)) {
          toItself++;
          return;
        }
        insecureForms.push({
          action,
          method,
          id: $form.attr('id') || '',
          name: $form.attr('name') || '',
        });
      }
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

    const message = `${counted(insecureForms.length, 'form')} ${agree(insecureForms.length, 'submits', 'submit')} to insecure HTTP URLs`;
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
