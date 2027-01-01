import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { registrableDomain } from '../../crawler/scope.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { externalTarget } from '../../site/external-links.js';
import { counted } from '../count.js';

/** The registered domain a URL is on, or undefined for one without (an IP address, `localhost`) */
function domainOf(url: string): string | undefined {
  try {
    return registrableDomain(new URL(url).hostname) ?? undefined;
  } catch {
    return undefined;
  }
}

/**
 * Rule: Check external link count
 *
 * Too many external links can be a signal of a link farm or low-quality
 * content. This rule warns if a page has more than 100 external links. A link
 * to another host of the page's own domain (`de.example.com`) leads to the same
 * owner, so it is counted apart; `a.github.io` and `b.github.io` are two owners.
 */
export const externalCountRule = defineRule({
  id: 'links-external-count',
  name: 'External Links Count',
  description: 'Checks that pages do not have an excessive number of external links',
  category: 'links',
  weight: 1,
  run: (context: AuditContext) => {
    const { links } = context;

    const own = domainOf(finalUrlOf(context));
    // `whatsapp://send` opens an app and leads to no site
    const offHost = links.filter((link) => !link.isInternal && externalTarget(link.href) !== null);
    const externalLinks = offHost.filter((link) => own === undefined || domainOf(link.href) !== own);
    const ownDomain = offHost.length > externalLinks.length && { ownDomainLinks: offHost.length - externalLinks.length };
    const externalCount = externalLinks.length;

    // Get unique external domains
    const externalDomains = [...new Set(
      externalLinks.map((link) => {
        try {
          return new URL(link.href).hostname;
        } catch {
          return 'unknown';
        }
      })
    )];

    // Threshold for excessive external links
    const threshold = 100;

    if (externalCount > threshold) {
      return warn(
        'links-external-count',
        `Page has ${externalCount} external links, more than ${threshold}. That is fine for a list of sources or a directory; look through them where it is neither`,
        {
          externalLinkCount: externalCount,
          uniqueDomains: externalDomains.length,
          topDomains: externalDomains.slice(0, 10),
          ...ownDomain,
          threshold,
          recommendation: 'Keep the links a reader has a use for, such as sources; remove those left over, and mark paid ones rel="sponsored"',
        }
      );
    }

    return pass(
      'links-external-count',
      externalCount === 0 ? 'Page has no external links' : `Page has ${counted(externalCount, 'external link')} across ${counted(externalDomains.length, 'domain')}`,
      {
        externalLinkCount: externalCount,
        uniqueDomains: externalDomains.length,
        topDomains: externalDomains.slice(0, 10),
        ...ownDomain,
      }
    );
  },
});
