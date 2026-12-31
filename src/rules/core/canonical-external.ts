import type { AuditContext } from '../../types.js';
import { isIP } from 'node:net';
import { defineRule, fail, notMeasured, pass, warn } from '../define-rule.js';
import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';
import { isBlockedAddress } from '../../net/address.js';

/** Names that never resolve on the public web (RFC 6761, RFC 8375, RFC 9476) and `.internal` */
const PRIVATE_NAME = /(?:^|\.)(?:localhost|local|localdomain|test|invalid|example|internal|lan|home\.arpa|alt)$/i;

/** Addresses a hosting platform gives a site before it has its own domain */
const PLATFORM_HOST =
  /\.(?:webflow\.io|myshopify\.com|vercel\.app|netlify\.app|pages\.dev|workers\.dev|herokuapp\.com|wpengine\.com|wpenginepowered\.com|kinsta\.cloud|pantheonsite\.io|azurewebsites\.net|web\.app|firebaseapp\.com|onrender\.com|framer\.app|framer\.website|wixsite\.com|squarespace\.com|hubspotpagebuilder\.com|ngrok\.io|ngrok-free\.app)$/i;

/** Whether a host is one no search engine can reach */
function isUnreachable(hostname: string): boolean {
  const bare = hostname.replace(/^\[|\]$/g, '');
  if (isIP(bare)) return isBlockedAddress(bare);
  return PRIVATE_NAME.test(bare) || !bare.includes('.');
}

/**
 * Rule: the canonical names another host
 *
 * Usually meant (syndication, one brand over several domains), so it passes
 * and the message says where the page's signals go. Two are mistakes left by
 * a build: a host no search engine can reach (`localhost`, a private
 * address), which fails, and the hosting platform's own address of a site
 * that has its domain (`shop.myshopify.com`, `site.webflow.io`), which warns.
 */

export const canonicalExternalRule = defineRule({
  id: 'core-canonical-external',
  name: 'Canonical on Another Host',
  description:
    'Finds a canonical URL left on a local or platform host, and reports one on any other host (legitimate for syndication, worth verifying)',
  category: 'core',
  weight: 1,
  run: (context: AuditContext) => {
    const { $ } = context;

    const href = $('link[rel="canonical"]').first().attr('href')?.trim();
    if (!href) {
      return notMeasured('core-canonical-external', 'No canonical tag declared', { found: false }, 'not-applicable');
    }

    let canonical: URL;
    let page: URL;
    try {
      canonical = new URL(href, baseUrlOf(context));
      // The host that served the page, after redirects
      page = new URL(finalUrlOf(context));
    } catch {
      return notMeasured(
        'core-canonical-external',
        'Canonical URL could not be parsed for host comparison',
        { found: true, canonicalUrl: href },
        'not-applicable'
      );
    }

    const details = { found: true, external: true, canonicalUrl: canonical.href, canonicalHost: canonical.host, pageHost: page.host };
    if (canonical.host !== page.host && isUnreachable(canonical.hostname) && !isUnreachable(page.hostname)) {
      return fail('core-canonical-external', `Canonical points to ${canonical.host}, which no search engine can reach`, {
        ...details,
        suggestion: `Point the canonical at the public address, on https://${page.host}`,
      });
    }
    if (canonical.host !== page.host && PLATFORM_HOST.test(canonical.hostname) && !PLATFORM_HOST.test(page.hostname) && !isUnreachable(page.hostname)) {
      return warn('core-canonical-external', `Canonical points to the hosting platform's address, ${canonical.host}, not to ${page.host}`, {
        ...details,
        suggestion: `Point the canonical at https://${page.host}, or set it as the site's primary domain on the platform`,
      });
    }

    if (canonical.host !== page.host) {
      return pass(
        'core-canonical-external',
        `Canonical points to an external host: ${canonical.host}`,
        {
          ...details,
          note: 'Cross-domain canonicals are legitimate for syndicated or consolidated content - verify the target is intentional, as this page cedes its ranking signals to the other host.',
        }
      );
    }

    return pass('core-canonical-external', 'Canonical points to a URL on the same host', {
      found: true,
      external: false,
      canonicalUrl: canonical.href,
    });
  },
});
