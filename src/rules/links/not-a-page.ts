import type { AuditContext, RuleResult } from '../../types.js';
import { notMeasured } from '../define-rule.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { isBotProtection } from '../../pages/bot-protection.js';
import { isSignInUrl } from '../visitor-url.js';
import { instantTarget, sendsOnTo } from './linked-by-design.js';

/** The whole of a file that proves to a search engine who owns the site: `google-site-verification: google1a2b.html` */
const VERIFICATION_FILE = /^\s*google-site-verification:\s*[\w.-]+\s*$/;

/** What may stand before the first tag: byte order mark, space, comments, XML declarations */
const PREAMBLE = /^(?:[\uFEFF\s]+|<!--[\s\S]*?-->|<\?[\s\S]*?\?>)+/;

/** The root of an RSS or Atom feed, as a server may send it under `text/html` */
const FEED_ROOT = /^<(?:rss|feed|rdf:RDF)(?=[\s>/])/;

/** Where the page sends every visitor at once; a refresh in `<noscript>` moves only those without scripts */
function sentOnTo(context: AuditContext): string | undefined {
  const byMeta = context.$('noscript meta[http-equiv="refresh" i]').length === 0 ? sendsOnTo(context) : undefined;
  return byMeta ?? instantTarget(context.headers['refresh']);
}

/** The result of a rule that asks a page for links, where what was read is no page of the site; undefined for a page */
export function notAPage(ruleId: string, context: AuditContext): RuleResult | undefined {
  if (VERIFICATION_FILE.test(context.html)) {
    return notMeasured(ruleId, 'A file that proves who owns the site, not a page: it needs no links', undefined, 'not-applicable');
  }
  if (isBotProtection(context)) return notMeasured(ruleId, 'Bot protection answered in place of the page, so its links are not known', undefined, 'could-not-verify');
  if (FEED_ROOT.test(context.html.slice(0, 65_536).replace(PREAMBLE, ''))) {
    return notMeasured(ruleId, 'A feed sent as text/html, not a page of links', undefined, 'not-applicable');
  }
  const target = sentOnTo(context);
  if (target !== undefined) return notMeasured(ruleId, `Not judged: it sends its visitors straight on to ${target}, so nobody follows a link here`, undefined, 'not-applicable');
  if (isSignInUrl(finalUrlOf(context)) && !isSignInUrl(context.url)) {
    return notMeasured(ruleId, 'A sign-in form answered in place of the page, so its links are not known', undefined, 'could-not-verify');
  }
  return undefined;
}
