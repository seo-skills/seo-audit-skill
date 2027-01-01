import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';
import { addressText, lowerCaseAddress } from '../url-text.js';
import { redirectChain, urlServiceFor } from '../../net/url-service.js';
import { rethrowIfAborted } from '../../shared/errors.js';
import { endsBroken, internalLinkTargets } from './link-targets.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { observedRedirectEnd } from '../../site/first-hops.js';
import { agree, counted } from '../count.js';

const ID = 'links-avoidable-redirect';
/**
 * The same targets `links-redirect-chains` follows, in the same order, so in
 * a run where both rules run every hop is asked once (the run's URL service
 * remembers each first response). A link outside the sample is judged too:
 * from the crawl's records, or from the status check `links-broken-internal`
 * makes of every link, which also says where the link ended.
 */
const SAMPLE = 20;
const LISTED = 10;

type FormChange = 'http to https' | 'letter case' | 'trailing slash' | 'query parameters';

/**
 * How the final URL differs from the linked one, when the only differences
 * are the scheme going from http to https, the letter case of the path, and
 * a trailing slash. Null when anything else changed (host, query, a
 * different path), which is a real move rather than a spelling.
 *
 * In a crawl, `pageKey` is the crawl's page key. A query that differs only
 * in what the key ignores (the order of the parameters, the ones it drops)
 * is then a change of form too: the redirect rules leave such a hop out of
 * the page's own chain, and this rule is where the link is named.
 */
export function formOnlyChanges(linked: string, final: string, pageKey?: (url: string) => string): FormChange[] | null {
  let from: URL;
  let to: URL;
  try {
    from = new URL(linked);
    to = new URL(final);
  } catch {
    return null;
  }
  const changes: FormChange[] = [];
  if (from.protocol !== to.protocol) {
    if (from.protocol !== 'http:' || to.protocol !== 'https:') return null;
    changes.push('http to https');
  }
  if (from.host !== to.host) return null;
  let queryChanged = false;
  if (from.search !== to.search) {
    if (!pageKey) return null;
    const sameQuery = new URL(to.href);
    sameQuery.search = from.search;
    if (pageKey(sameQuery.href) !== pageKey(to.href)) return null;
    queryChanged = true;
  }
  if (from.pathname !== to.pathname) {
    // Decoded, so that /Ürün and /ürün differ in letter case only
    const sameLetters = (a: string, b: string) => lowerCaseAddress(addressText(a)) === lowerCaseAddress(addressText(b));
    const bare = (path: string) => (path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path);
    if (bare(from.pathname) === bare(to.pathname)) changes.push('trailing slash');
    else if (sameLetters(from.pathname, to.pathname)) changes.push('letter case');
    else if (sameLetters(bare(from.pathname), bare(to.pathname))) changes.push('letter case', 'trailing slash');
    else return null;
  }
  if (queryChanged) changes.push('query parameters');
  return changes.length > 0 ? changes : null;
}

/** Where a link's redirects end; null when it could not be told */
type LinkEnd = { finalUrl: string; status: number; hops: number; loop?: true } | null;

/**
 * Rule: internal links point at the URL form the site serves
 *
 * A link to `/About` that redirects to `/about/`, or to `http://` on an https
 * site, costs every visitor and crawler a round trip the site could avoid by
 * writing the link the way the server wants it. Google Search Central
 * ("Redirects and Google Search") suggests linking to the final URL rather
 * than relying on a redirect. Real moves are `links-redirect-chains`' to
 * report; this one names links where only the spelling differs.
 *
 * In a crawl, each link is first read from what the crawl recorded for that
 * exact URL (`site.formStatus`: the form it fetched and the other forms it
 * checked), so no request is made for a link the crawl already asked.
 */
export const avoidableRedirectRule = defineRule({
  id: ID,
  name: 'Internal Links Redirected for URL Form',
  description: 'Flags internal links that redirect only to add or drop a trailing slash, change letter case, or move from http to https',
  category: 'links',
  weight: 2,
  advisory: true,
  run: async (context: AuditContext) => {
    const targets = internalLinkTargets(context.links, finalUrlOf(context));
    if (targets.length === 0) {
      return notMeasured(ID, 'No internal links to other pages', undefined, 'not-applicable');
    }

    const sampled = new Set(targets.slice(0, SAMPLE));
    const flagged: Array<{ url: string; finalUrl: string; changes: FormChange[] }> = [];
    let checked = 0;
    let unknown = 0;
    let fromCrawl = 0;
    for (const url of targets) {
      let end: LinkEnd | undefined = observedRedirectEnd(context.site, url);
      if (end !== undefined) fromCrawl++;
      else {
        try {
          if (!sampled.has(url)) {
            const info = await urlServiceFor(context).status(url);
            end = info.status === 0 || info.rateLimited ? null : { finalUrl: info.finalUrl, status: info.status, hops: info.finalUrl === url ? 0 : 1 };
          } else {
            const chain = await redirectChain(context, url, 5);
            end = chain.statusCode === 0 && !chain.loop ? null : { finalUrl: chain.finalUrl, status: chain.statusCode, hops: chain.redirectCount, ...(chain.loop && { loop: true as const }) };
          }
        } catch (error) {
          rethrowIfAborted(error, context.signal);
          end = null;
        }
      }
      if (end === null) {
        unknown++;
        continue;
      }
      checked++;
      // A loop never lands on a page: links-redirect-chains reports it
      if (end.hops === 0 || end.loop) continue;
      // Broken in either form: links-broken-internal names it
      if (endsBroken(end.status)) continue;
      const changes = formOnlyChanges(url, end.finalUrl, context.site?.normalize);
      if (changes) flagged.push({ url, finalUrl: end.finalUrl, changes });
    }

    if (checked === 0) {
      return notMeasured(ID, `${counted(unknown, 'internal link')} checked gave no answer`, undefined, 'could-not-verify');
    }
    const details = {
      checked,
      totalInternalLinks: targets.length,
      ...(fromCrawl > 0 && { readFromCrawl: fromCrawl }),
      ...(unknown > 0 && { noAnswer: unknown }),
    };
    if (flagged.length === 0) {
      return pass(ID, `${checked === 1 ? 'The 1 internal link checked does not redirect' : `None of the ${checked} internal links checked redirects`} only to change the URL's form${unknown > 0 ? `; ${unknown} gave no answer` : ''}`, details);
    }
    const first = flagged[0];
    return warn(
      ID,
      `${counted(flagged.length, 'internal link')} ${agree(flagged.length, 'redirects', 'redirect')} only to change the URL's form; first, ${first.url} goes to ${first.finalUrl} (${first.changes.join(', ')})`,
      {
        ...details,
        flagged: flagged.slice(0, LISTED),
        recommendation: 'Write each link the way the server serves the page: the same scheme, letter case, trailing slash and query.',
      }
    );
  },
});
