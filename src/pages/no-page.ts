/**
 * Whether what a URL answered with is a page at all, decided here once for
 * every rule.
 *
 * An audit holds documents that nobody reads as a page of the site: the body of
 * a redirect, an error shown with status 200, the sign-in form that answered in
 * place of a page, a feed, a document that only sends the browser on, a file
 * that proves who owns the site. A title, an H1 or a canonical missing there is
 * no problem of the site, so the rules that ask for a page's content say "not
 * measured". Those about the answer itself still run, and one of them reports
 * what is wrong with it. So do those about the screen, where a visitor sees
 * one: `audit/page-rules.ts` has who is asked of which kind.
 *
 * An answer of 4xx or 5xx is further off still: see `error-pages.ts`.
 */
import type { AuditContext } from '../types.js';
import { finalUrlOf } from '../crawler/url-filter.js';
import { forwardsTo } from '../rules/content/utils/unread-page.js';
import { writtenText } from '../rules/content/utils/text-extractor.js';
import { addressChanges } from '../rules/redirect/script-redirects.js';
import { isSignInUrl } from '../rules/visitor-url.js';
import { showsErrorPage } from './error-screen.js';
import { noPageAs, type NoPage } from './no-page-messages.js';
import { hasSignInForm } from './sign-in-form.js';
import { isVerificationFile } from './verification-file.js';

/** What may stand before the first tag: byte order mark, space, comments, XML declarations */
const PREAMBLE = /^(?:[\uFEFF\s]+|<!--[\s\S]*?-->|<\?[\s\S]*?\?>)+/;

/** The root of an RSS or Atom feed or of a sitemap, as a server may send it under `text/html` */
const XML_ROOT = /^<(?:rss|feed|rdf:RDF|urlset|sitemapindex|opml)(?=[\s>/])/;

const isXmlFile = ({ html }: Pick<AuditContext, 'html'>): boolean => XML_ROOT.test(html.slice(0, 65_536).replace(PREAMBLE, ''));

/** What a body shows or holds ready for a script to fill */
const HOLDS = 'img, picture, svg, video, canvas, iframe, form, [id]';

/**
 * Whether the whole document is a script that changes the address: an empty
 * body, and no script of a file that could draw the page after all.
 */
function onlyLeavesByScript({ $, url, finalUrl }: AuditContext): boolean {
  const body = $('body').get(0);
  if (!body || writtenText($, body).trim() !== '' || $('body').find(HOLDS).length > 0 || $('script[src]').length > 0) return false;
  const address = finalUrlOf({ url, finalUrl });
  return $('script').toArray().some((script) => addressChanges($(script).text(), address).onLoad.length > 0);
}

function read(context: AuditContext): NoPage | null {
  const { statusCode, url } = context;
  if (statusCode >= 300 && statusCode < 400) return noPageAs('redirect', statusCode);
  if (isVerificationFile(context)) return noPageAs('ownershipFile');
  if (isXmlFile(context)) return noPageAs('feed');
  const byRefresh = forwardsTo(context);
  if (byRefresh !== null) return noPageAs('refresh', byRefresh);
  if (onlyLeavesByScript(context)) return noPageAs('script');
  const error = showsErrorPage(context);
  if (error !== null) return noPageAs('errorScreen', error);
  const finalUrl = finalUrlOf(context);
  if (isSignInUrl(finalUrl) && !isSignInUrl(url) && hasSignInForm(context)) return noPageAs('signIn', finalUrl);
  return null;
}

const answers = new WeakMap<AuditContext, NoPage | null>();

/** Why an answer is no page of the site, or null for a page */
export function noPage(context: AuditContext): NoPage | null {
  let answer = answers.get(context);
  if (answer === undefined) answers.set(context, (answer = read(context)));
  return answer;
}
