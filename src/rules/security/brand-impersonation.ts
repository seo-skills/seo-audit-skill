import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { registrableDomain } from '../../crawler/scope.js';
import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';
import { agree, counted } from '../count.js';

interface Brand {
  label: RegExp;
  hosts: string[];
}

/**
 * A control that is the brand's button and nothing else, but for an arrow: "How
 * to sign in with Google: a guide" is an article.
 */
const button = (brand: string): RegExp => new RegExp(`^[\\s\\p{P}\\p{S}]*(?:sign in|continue|log in) with ${brand}[\\s\\p{P}\\p{S}]*$`, 'iu');

const BRANDS: Brand[] = [
  { label: button('google'), hosts: ['google.com', 'accounts.google.com'] },
  { label: button('microsoft'), hosts: ['microsoft.com', 'login.microsoftonline.com', 'live.com'] },
  { label: button('apple'), hosts: ['apple.com', 'appleid.apple.com'] },
];

/** Services a site hands its sign-in to, which then go on to the brand */
const SIGN_IN_SERVICES = [
  'auth0.com', 'okta.com', 'amazoncognito.com', 'b2clogin.com', 'clerk.com', 'clerk.accounts.dev', 'supabase.co', 'firebaseapp.com',
];

const isOnOneOf = (host: string, domains: readonly string[]): boolean =>
  domains.some((domain) => host === domain || host.endsWith(`.${domain}`));

function hostOf(href: string, pageUrl: string): string | null {
  try {
    return new URL(href, pageUrl).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** Another host of the page's own domain, `auth.example.com`; `other.github.io` is somebody else's */
function isSameOwner(host: string, pageHost: string): boolean {
  return host === pageHost || (registrableDomain(host) ?? host) === registrableDomain(pageHost);
}

/** What a control says, without the title of an icon in it */
function labelOf(node: ReturnType<AuditContext['$']>): string {
  const copy = node.clone();
  copy.find('svg, style, script').remove();
  return copy.text().replace(/\s+/g, ' ').trim();
}

/**
 * Rule: Brand sign-in pointing at the wrong host
 *
 * A "Sign in with Google" control whose destination is not Google, and not
 * this site, is a credential-harvesting pattern. A start URL on the site's own
 * domain (/auth/google, auth.example.com) or at a known sign-in service is left alone.
 */
export const brandImpersonationRule = defineRule({
  id: 'security-brand-impersonation',
  name: 'Brand Sign-In Destination',
  description: 'Checks that brand sign-in links point at the brand, this site or a known sign-in service',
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
      // A form may hold more than its button
      const texts = [node, ...(node.is('form') ? node.find('button').toArray().map((button) => context.$(button)) : [])].map(labelOf);
      const brand = BRANDS.find((item) => texts.some((text) => item.label.test(text)));
      if (!brand) return;
      const text = texts.find((label) => brand.label.test(label))!;
      controls++;
      const href = node.attr('href') || node.attr('action') || '';
      const host = hostOf(href, baseUrlOf(context));
      if (!host || isSameOwner(host, pageHost) || isOnOneOf(host, brand.hosts) || isOnOneOf(host, SIGN_IN_SERVICES)) return;
      if (found.length < 5) found.push({ text: text.slice(0, 80), host });
    });

    if (found.length === 0) {
      return pass(
        'security-brand-impersonation',
        controls === 0
          ? 'No brand sign-in links on this page'
          : `${counted(controls, 'brand sign-in control')} ${agree(controls, 'points', 'point')} at the brand, this site or a known sign-in service`,
        { found: [], checked: controls }
      );
    }

    return warn(
      'security-brand-impersonation',
      `${counted(found.length, 'brand sign-in control')} ${agree(found.length, 'points', 'point')} at an unexpected host`,
      {
        found,
        recommendation:
          'Point "Sign in with …" controls at the brand host, or at a URL on your own site that starts the real flow.',
      }
    );
  },
});
