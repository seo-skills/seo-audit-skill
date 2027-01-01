import type { AuditContext } from '../../types.js';
import { countedUnder, defineRule, pass, warn } from '../define-rule.js';
import { isIP } from 'node:net';
import { isBlockedAddress } from '../../net/address.js';
import { isLocalUrl } from './localhost.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { agree, counted } from '../count.js';

/**
 * Rule: Check for HTTPS to HTTP downgrade links
 *
 * Pages served over HTTPS should not link to HTTP resources,
 * as this can cause mixed content warnings and security issues.
 */
export const httpsDowngradeRule = defineRule({
  id: 'links-https-downgrade',
  name: 'No HTTPS Downgrade Links',
  description: 'Checks that HTTPS pages do not link to HTTP URLs',
  category: 'links',
  weight: 1,
  run: (context: AuditContext) => {
    const { links } = context;
    // The protocol the page was served over, after redirects
    const url = finalUrlOf(context);

    // Only check HTTPS pages
    if (!url.startsWith('https://')) {
      return pass(
        'links-https-downgrade',
        'Page is not served over HTTPS, check not applicable',
        { pageProtocol: 'http' }
      );
    }

    // Find links that downgrade to HTTP
    const httpLinks = links.filter((link) => {
      try {
        const linkUrl = new URL(link.href);
        if (linkUrl.protocol !== 'http:') return false;
        // A device on the reader's own network (http://192.168.1.1) has no certificate to serve
        const address = linkUrl.hostname.replace(/^\[|\]$/g, '');
        return !(isIP(address) && isBlockedAddress(address)) || isLocalUrl(link.href, context);
      } catch {
        return false;
      }
    });

    if (httpLinks.length > 0) {
      // Get unique domains being linked to via HTTP
      const httpDomains = [...new Set(
        httpLinks.map((link) => {
          try {
            return new URL(link.href).hostname;
          } catch {
            return 'unknown';
          }
        })
      )];

      // A development address is the wrong address, whatever its scheme
      if (httpLinks.every((link) => isLocalUrl(link.href, context))) {
        return countedUnder('links-https-downgrade', 'links-localhost', `${counted(httpLinks.length, 'link')} ${agree(httpLinks.length, 'goes', 'go')} to a development address over HTTP`, {
          httpLinkCount: httpLinks.length,
          httpDomains: httpDomains.slice(0, 10),
        });
      }

      return warn(
        'links-https-downgrade',
        `Found ${counted(httpLinks.length, 'link')} from HTTPS page to HTTP URLs`,
        {
          httpLinkCount: httpLinks.length,
          httpDomains: httpDomains.slice(0, 10),
          httpLinks: httpLinks.slice(0, 10).map((l) => ({
            href: l.href,
            text: l.text,
          })),
        }
      );
    }

    return pass(
      'links-https-downgrade',
      'All links maintain HTTPS security',
      { totalLinksChecked: links.length }
    );
  },
});
