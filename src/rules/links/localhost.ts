import type { AuditContext } from '../../types.js';
import { defineRule, pass, fail } from '../define-rule.js';
import { baseUrlOf } from '../../crawler/url-filter.js';

/** Common development server ports */
const DEV_PORTS = new Set(['3000', '8080', '8000', '4200', '5173', '5000']);

/**
 * Whether a host names this machine: `localhost` and its subdomains (RFC 6761
 * reserves `.localhost` for loopback), the 127.0.0.0/8 loopback block, the
 * unspecified address 0.0.0.0 and the IPv6 loopback ::1.
 */
function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  return (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    /^127(?:\.\d{1,3}){3}$/.test(host) ||
    host === '0.0.0.0' ||
    host === '[::1]'
  );
}

/**
 * The host-level reason a URL is a development reference, or null. Only the
 * parsed host and port are read: a path or query that mentions "localhost"
 * (`/blog/localhost-tips`, `?next=http://127.0.0.1`) is not one.
 */
function localhostReason(url: URL): string | null {
  if (url.protocol !== 'http:' && url.protocol !== 'https:' && url.protocol !== 'ws:' && url.protocol !== 'wss:') {
    return null;
  }
  if (isLoopbackHost(url.hostname)) return 'loopback host';
  if (DEV_PORTS.has(url.port)) return 'development server port';
  return null;
}

/** Whether an absolute URL is one links-localhost reports */
export function isLocalUrl(href: string): boolean {
  try {
    return localhostReason(new URL(href)) !== null;
  } catch {
    return false;
  }
}

/**
 * Parse an attribute value that names its own host: an absolute URL or a
 * protocol-relative one. A relative path stays on the page's host, so it can
 * never point somewhere else and is not read.
 */
function hostedUrl(raw: string, pageUrl: string): URL | null {
  const value = raw.trim();
  const absolute = /^[a-z][a-z0-9+.-]*:/i.test(value);
  if (!absolute && !value.startsWith('//')) return null;
  try {
    return absolute ? new URL(value) : new URL(value, pageUrl);
  } catch {
    return null;
  }
}

/**
 * Rule: Check for links pointing to localhost or development server URLs
 *
 * Links to localhost, 127.0.0.1, 0.0.0.0, or common dev ports (3000, 8080,
 * 8000, 4200, 5173, 5000) indicate leftover development references that will
 * not resolve for real users or search engine crawlers. The URL's host and
 * port are matched, never the text of its path or query.
 */
export const localhostRule = defineRule({
  id: 'links-localhost',
  name: 'No Localhost Links',
  description: 'Checks for links pointing to localhost, 127.0.0.1, or common development server ports',
  category: 'links',
  weight: 8,
  run: (context: AuditContext) => {
    const found: Array<{ element: string; href: string }> = [];

    // 1. Check context.links (already-extracted anchor hrefs, resolved)
    for (const link of context.links) {
      const url = hostedUrl(link.href, baseUrlOf(context));
      if (url && localhostReason(url)) {
        found.push({ element: 'a', href: link.href });
      }
    }

    // 2. Scan raw href/src attributes on a, link, script, img elements
    //    This catches references that may not be in context.links (e.g. <link>, <script>, <img>)
    const selector = 'a[href], link[href], script[src], img[src]';
    context.$(selector).each((_i, el) => {
      const node = context.$(el);
      const href = node.attr('href') || node.attr('src') || '';
      if (!href) return;

      const url = hostedUrl(href, baseUrlOf(context));
      if (url && localhostReason(url)) {
        const tag = (el as unknown as { tagName: string }).tagName || 'unknown';
        // Avoid duplicates from context.links already captured above
        const alreadyCaptured = found.some(
          (f) => (f.href === href || f.href === url.href) && f.element === tag
        );
        if (!alreadyCaptured) {
          found.push({ element: tag, href });
        }
      }
    });

    if (found.length > 0) {
      return fail(
        'links-localhost',
        `Found ${found.length} localhost/development URL reference(s)`,
        {
          localhostCount: found.length,
          localhostLinks: found.slice(0, 10),
          recommendation:
            'Replace localhost and development URLs with production URLs before deploying',
        }
      );
    }

    return pass(
      'links-localhost',
      'No localhost or development URL references found',
      { totalElementsChecked: context.links.length }
    );
  },
});
