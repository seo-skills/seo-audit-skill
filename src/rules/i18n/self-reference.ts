import type { AuditContext } from '../../types.js';
import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';
import { readCanonical } from '../../pages/indexability.js';

const samePage = (a: URL, b: URL): boolean => a.host === b.host && a.pathname === b.pathname;

/**
 * How to tell whether an hreflang entry is the page's self-reference.
 *
 * An entry names the page when it points at the URL that served it (host and
 * path). A page whose canonical is another address carries that address's set,
 * so there an entry for the canonical is the self-reference: adding the
 * non-canonical address to the set would be wrong. An entry for the page's own
 * address still counts, and `i18n-hreflang-to-non-canonical` reports it.
 *
 * @returns null when the page's URL cannot be parsed
 */
export function selfReference(context: AuditContext): { names: (href: string) => boolean; canonicalElsewhere?: string } | null {
  const { $, headers, url } = context;
  const finalUrl = finalUrlOf(context);
  const base = baseUrlOf(context);
  if (!URL.canParse(finalUrl)) return null;
  const targets = [new URL(finalUrl)];
  const declared = readCanonical({ $, headers, url, finalUrl, baseUrl: base });
  const canonical = declared ? new URL(declared) : undefined;
  const elsewhere = canonical !== undefined && !samePage(canonical, targets[0]);
  if (elsewhere) targets.push(canonical);

  return {
    names: (href) => URL.canParse(href, base) && targets.some((target) => samePage(new URL(href, base), target)),
    ...(elsewhere && { canonicalElsewhere: canonical.href }),
  };
}
