import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';
import { redirectChain } from '../../net/url-service.js';
import { rethrowIfAborted } from '../../errors.js';
import { internalLinkTargets } from './link-targets.js';

const ID = 'links-avoidable-redirect';
/**
 * The same targets `links-redirect-chains` follows, in the same order, so in
 * a run where both rules run every hop is asked once (the run's URL service
 * remembers each HEAD).
 */
const SAMPLE = 20;
const LISTED = 10;

type FormChange = 'http to https' | 'letter case' | 'trailing slash';

/**
 * How the final URL differs from the linked one, when the only differences
 * are the scheme going from http to https, the letter case of the path, and
 * a trailing slash. Null when anything else changed (host, query, a
 * different path), which is a real move rather than a spelling.
 */
export function formOnlyChanges(linked: string, final: string): FormChange[] | null {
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
  if (from.host !== to.host || from.search !== to.search) return null;
  if (from.pathname !== to.pathname) {
    const bare = (path: string) => (path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path);
    if (bare(from.pathname) === bare(to.pathname)) changes.push('trailing slash');
    else if (from.pathname.toLowerCase() === to.pathname.toLowerCase()) changes.push('letter case');
    else if (bare(from.pathname).toLowerCase() === bare(to.pathname).toLowerCase()) changes.push('letter case', 'trailing slash');
    else return null;
  }
  return changes.length > 0 ? changes : null;
}

/**
 * Rule: internal links point at the URL form the site serves
 *
 * A link to `/About` that redirects to `/about/`, or to `http://` on an https
 * site, costs every visitor and crawler a round trip the site could avoid by
 * writing the link the way the server wants it. Google Search Central
 * ("Redirects and Google Search") suggests linking to the final URL rather
 * than relying on a redirect. Real moves are `links-redirect-chains`' to
 * report; this one names links where only the spelling differs.
 */
export const avoidableRedirectRule = defineRule({
  id: ID,
  name: 'Internal Links Redirected for URL Form',
  description: 'Flags internal links that redirect only to add or drop a trailing slash, change letter case, or move from http to https',
  category: 'links',
  weight: 2,
  advisory: true,
  run: async (context: AuditContext) => {
    const targets = internalLinkTargets(context.links, context.url);
    if (targets.length === 0) {
      return notMeasured(ID, 'No internal links to other pages', undefined, 'not-applicable');
    }

    const sampled = targets.slice(0, SAMPLE);
    const flagged: Array<{ url: string; finalUrl: string; changes: FormChange[] }> = [];
    let unknown = 0;
    for (const url of sampled) {
      try {
        const chain = await redirectChain(context, url, 5);
        if (chain.statusCode === 0) {
          unknown++;
          continue;
        }
        if (chain.redirectCount === 0) continue;
        const changes = formOnlyChanges(url, chain.finalUrl);
        if (changes) flagged.push({ url, finalUrl: chain.finalUrl, changes });
      } catch (error) {
        rethrowIfAborted(error, context.signal);
        unknown++;
      }
    }

    const checked = sampled.length - unknown;
    if (checked === 0) {
      return notMeasured(ID, `None of the ${sampled.length} sampled internal link(s) answered`, undefined, 'could-not-verify');
    }
    const details = {
      checked,
      totalInternalLinks: targets.length,
      ...(unknown > 0 && { noAnswer: unknown }),
    };
    if (flagged.length === 0) {
      return pass(ID, `None of the ${checked} sampled internal link(s) redirects only to change the URL's form`, details);
    }
    const first = flagged[0];
    return warn(
      ID,
      `${flagged.length} internal link(s) redirect only to change the URL's form; first, ${first.url} goes to ${first.finalUrl} (${first.changes.join(', ')})`,
      {
        ...details,
        flagged: flagged.slice(0, LISTED),
        recommendation: 'Write each link the way the server serves the page: the same scheme, letter case and trailing slash.',
      }
    );
  },
});
