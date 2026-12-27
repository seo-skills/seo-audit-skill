import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';
import { agree, counted } from '../count.js';

interface Brand {
  label: RegExp;
  hosts: string[];
}

const BRANDS: Brand[] = [
  { label: /sign in with google|continue with google|log in with google/i, hosts: ['google.com', 'accounts.google.com'] },
  { label: /sign in with microsoft|continue with microsoft|log in with microsoft/i, hosts: ['microsoft.com', 'login.microsoftonline.com', 'live.com'] },
  { label: /sign in with apple|continue with apple|log in with apple/i, hosts: ['apple.com', 'appleid.apple.com'] },
];

function hostOf(href: string, pageUrl: string): string | null {
  try {
    return new URL(href, pageUrl).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function isBrandHost(host: string, brand: Brand): boolean {
  return brand.hosts.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
}

/**
 * Rule: Brand sign-in pointing at the wrong host
 *
 * A "Sign in with Google" control whose destination is not Google, and not
 * this site, is a credential-harvesting pattern. A same-host /auth/google
 * start URL is left alone.
 */
export const brandImpersonationRule = defineRule({
  id: 'security-brand-impersonation',
  name: 'Brand Sign-In Destination',
  description: 'Checks that brand sign-in links point at the brand or stay on this host',
  category: 'security',
  weight: 6,
  run: (context: AuditContext) => {
    let pageHost = '';
    try {
      pageHost = new URL(finalUrlOf(context)).hostname.toLowerCase();
    } catch {
      pageHost = '';
    }

    const found: Array<{ text: string; host: string }> = [];
    let controls = 0;

    context.$('a[href], form[action]').each((_, el) => {
      const node = context.$(el);
      const text = node.text().replace(/\s+/g, ' ').trim();
      const brand = BRANDS.find((item) => item.label.test(text));
      if (!brand) return;
      controls++;
      const href = node.attr('href') || node.attr('action') || '';
      const host = hostOf(href, baseUrlOf(context));
      if (!host || host === pageHost || isBrandHost(host, brand)) return;
      if (found.length < 5) found.push({ text: text.slice(0, 80), host });
    });

    if (found.length === 0) {
      return pass(
        'security-brand-impersonation',
        controls === 0
          ? 'No brand sign-in links on this page'
          : `${counted(controls, 'brand sign-in control')} ${agree(controls, 'points', 'point')} at the brand or this host`,
        { found: [], checked: controls }
      );
    }

    return warn(
      'security-brand-impersonation',
      `${counted(found.length, 'brand sign-in control')} ${agree(found.length, 'points', 'point')} at an unexpected host`,
      {
        found,
        recommendation:
          'Point "Sign in with …" controls at the brand host, or at a URL on your own host that starts the real flow.',
      }
    );
  },
});
