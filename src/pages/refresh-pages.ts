/**
 * What an audit says about a page that is only an instant refresh.
 *
 * `<meta http-equiv="refresh" content="0; url=/new">` sends the browser on
 * before anybody reads the document, and Google treats it as a permanent
 * redirect ("Redirects and Google Search"). Static hosts write such a page,
 * titled "Redirecting", for an address that moved. A missing description or
 * viewport on it is not a problem of the site: `redirect-meta-refresh` and
 * `redirect-http-refresh` say what is wrong with the redirect itself.
 *
 * Unlike a URL that redirects over HTTP, the crawl holds this page's own
 * document, so rules about its answer (headers, links, robots, a canonical it
 * does have) still run.
 */
import type { AuditContext } from '../types.js';
import { baseUrlOf, finalUrlOf } from '../crawler/url-filter.js';
import { parseRefresh } from '../rules/redirect/refresh.js';

/** Rules that ask for something only a page people read needs */
export const NOT_ASKED_OF_REFRESH: ReadonlySet<string> = new Set([
  'core-canonical-present',
  'core-description-present',
  'core-favicon-present',
  'core-h1-present',
  'core-title-length',
  'core-title-present',
  'core-title-unique',
  'core-viewport-present',
  'i18n-lang-attribute',
  'social-og-title',
  'social-profiles',
  'social-share-buttons',
  'social-twitter-card',
]);

/** The URL an instant refresh sends this page to; undefined when it stays, waits, or only reloads itself */
export function instantRefreshTarget(context: Pick<AuditContext, '$' | 'headers' | 'url' | 'finalUrl' | 'baseUrl'>): string | undefined {
  const { $, headers } = context;
  // Inside <noscript> it is for browsers without scripts only
  const meta = $('meta[http-equiv="refresh" i]')
    .filter((_, el) => $(el).closest('noscript').length === 0)
    .first()
    .attr('content');
  const written: Array<[string | undefined, string]> = [
    [headers.refresh, finalUrlOf(context)],
    [meta, baseUrlOf(context)],
  ];
  for (const [value, base] of written) {
    const refresh = value ? parseRefresh(value) : null;
    if (refresh?.delay !== 0 || !refresh.targetUrl) continue;
    try {
      const target = new URL(refresh.targetUrl, base);
      const own = new URL(finalUrlOf(context));
      target.hash = own.hash = '';
      if (target.href !== own.href) return target.href;
    } catch {
      // Not a URL: the browser goes nowhere
    }
  }
  return undefined;
}
