import type { AuditContext } from '../../types.js';
import { defineRule, pass, fail, warn } from '../define-rule.js';
import { isIP } from 'node:net';
import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';
import { registrableDomain } from '../../crawler/scope.js';
import { isBlockedAddress } from '../../net/address.js';
import { isAuditedLocalServer, isLoopbackHost, notToldFromLoopback } from '../loopback.js';
import { counted } from '../count.js';
import { visibleText } from '../a11y/visible-text.js';

/** Common development server ports */
const DEV_PORTS = new Set(['3000', '8080', '8000', '4200', '5173', '5000']);

/** Names no public DNS answers for (RFC 6761, RFC 6762, ICANN's `.internal`) */
const LOCAL_NAME = /\.(?:local|localdomain|test|internal|lan)$/i;

/**
 * Whether a development port on this host says the link was left over: a
 * machine of a private network, or the page's own domain at a port the page is
 * not on. Another public host may serve anything on 8080.
 */
function isDevelopmentHost(url: URL, page: AuditContext): boolean {
  const host = url.hostname.replace(/\.$/, '');
  const address = host.replace(/^\[|\]$/g, '');
  if (isIP(address)) return isBlockedAddress(address);
  if (!host.includes('.') || LOCAL_NAME.test(host)) return true;
  try {
    const own = new URL(finalUrlOf(page));
    const domain = registrableDomain(host);
    return domain !== null && domain === registrableDomain(own.hostname) && own.port !== url.port;
  } catch {
    return false;
  }
}

/**
 * The host-level reason a URL is a development reference, or null. Only the
 * parsed host and port are read: a path or query that mentions "localhost"
 * (`/blog/localhost-tips`, `?next=http://127.0.0.1`) is not one.
 */
function localhostReason(url: URL, page: AuditContext): string | null {
  if (url.protocol !== 'http:' && url.protocol !== 'https:' && url.protocol !== 'ws:' && url.protocol !== 'wss:') {
    return null;
  }
  if (isLoopbackHost(url.hostname)) return 'loopback host';
  if (DEV_PORTS.has(url.port) && isDevelopmentHost(url, page)) return 'development server port';
  return null;
}

/** Whether an absolute URL is one links-localhost reports on this page */
export function isLocalUrl(href: string, page: AuditContext): boolean {
  try {
    const url = new URL(href);
    return localhostReason(url, page) !== null && !isAuditedLocalServer(url, page);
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
 * 8000, 4200, 5173, 5000) of a private host or of the site's own domain indicate leftover development references that will
 * not resolve for real users or search engine crawlers. The URL's host and
 * port are matched, never the text of its path or query.
 *
 * On a development server every link of the site is one of these, and says
 * nothing about the live site: not measured. A link from it to another port
 * of this machine still fails, since the site's own address does not explain
 * it: the live page is likely to carry it too.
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
      if (url && localhostReason(url, context) && !isAuditedLocalServer(url, context)) {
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
      if (url && localhostReason(url, context) && !isAuditedLocalServer(url, context)) {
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
      // `<a href="http://localhost:8000">http://localhost:8000</a>` shows the address itself, or its
      // path, as a tutorial does: it may be the reader's own server
      const bare = (address: string) => address.trim().replace(/^[a-z]+:\/\//i, '').replace(/\/$/, '').toLowerCase();
      const spelledOut = new Set<string>();
      const otherwise = new Set<string>();
      context.$('a[href]').each((_i, el) => {
        const node = context.$(el);
        const url = hostedUrl(node.attr('href')!, baseUrlOf(context));
        if (!url) return;
        const text = bare(visibleText(node.text()));
        const shown = text === bare(node.attr('href')!) || (url.pathname !== '/' && text === bare(url.pathname));
        (shown ? spelledOut : otherwise).add(url.href);
      });
      if (found.every(({ element, href }) => element === 'a' && URL.canParse(href) && spelledOut.has(new URL(href).href) && !otherwise.has(new URL(href).href))) {
        return warn('links-localhost', `${counted(found.length, 'link shows', 'links show')} a localhost address to the reader, as a tutorial does`, {
          localhostCount: found.length,
          localhostLinks: found.slice(0, 10),
          recommendation: "Where the address is the reader's own server, write it as <code> without a link. Otherwise put the production URL in its place.",
        });
      }

      return fail(
        'links-localhost',
        `Found ${counted(found.length, 'localhost/development URL reference')}`,
        {
          localhostCount: found.length,
          localhostLinks: found.slice(0, 10),
          recommendation:
            'Replace localhost and development URLs with production URLs before deploying',
        }
      );
    }

    const local = notToldFromLoopback('links-localhost', context, 'links to it are the site itself; audit the live address to find development links left on it');
    if (local) return local;

    return pass(
      'links-localhost',
      'No localhost or development URL references found',
      { totalElementsChecked: context.links.length }
    );
  },
});
