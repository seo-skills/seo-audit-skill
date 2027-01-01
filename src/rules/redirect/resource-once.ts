import type { AuditContext, FileAnswer, FileKind, PageFile } from '../../types.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { pageFiles } from '../../site/page-files.js';
import { resourceRequests } from '../../site/resource-requests.js';
import { agree, counted } from '../count.js';
import { leadsToAnotherSite } from '../eeat/page-elements.js';
import { defineRule, notMeasured, pass, warn } from '../define-rule.js';

const ID = 'redirect-resource-once';
const MAX_LISTED = 20;

/**
 * Redirects that say the address has moved for good. RFC 9110, §15.4.2 on 301:
 * "any future references to this resource ought to use one of the enclosed
 * URIs", and §15.4.9 says the same of 308. On 302 and 307 it is the other way
 * round (§15.4.3): "the client ought to continue to use the target URI for
 * future requests", so a CDN's `latest`, a signed link and a file behind a
 * session keep the address they have
 * (https://www.rfc-editor.org/rfc/rfc9110.html#section-15.4).
 */
const MOVED_FOR_GOOD: ReadonlySet<number | null> = new Set([301, 308]);

/** A query that is good for one visitor or for a while: a signature, a token, an expiry */
const SIGNED = /[?&](?:x-(?:amz|goog)-[a-z-]+|sig(?:nature)?|token|expires?|policy|key-pair-id|hmac|session(?:id)?)=/i;

/** The version in an address, as a package CDN writes it: `@1.2.3`, `/v2.1/`, `-3.7.1.min.js` */
const VERSION = /(?:[@/-]v?)\d+\.\d+(?:\.\d+)?(?=[/.@-]|$)/i;

/** What a build writes from a file's content, in hex: `0f3a9c1d`. A date or a size has no letters or is no hex */
const HEX_HASH = /^(?=.*\d)(?=.*[a-f])[0-9a-f]{8,}$/i;

/** The same as newer build tools write it, with all 64 letters: `BkQ3x9zA` */
const MIXED_HASH = /^(?=.*\d)(?=.*[a-z])(?=.*[A-Z])[A-Za-z0-9]{8,}$/;

const nameOf = (url: string): string => new URL(url).pathname.split('/').pop()!;

/** The part of a file name before its first dot, hash or version: what stays the same from build to build */
const stemOf = (url: string): string => nameOf(url).replace(/\.\w+$/, '').toLowerCase();

/**
 * Whether the target is one build of the file: its name or version holds only
 * until the next release, and the address the page has now outlives it.
 */
function isOneBuild(url: string, target: string, kind: FileKind): boolean {
  const hashed = (address: string, hash: RegExp) => nameOf(address).split(/[.\-_]/).some((part) => hash.test(part));
  // A picture may keep a hash for good, as an upload does: a build adds it to the name the picture had
  if (kind === 'image') return !hashed(url, HEX_HASH) && hashed(target, HEX_HASH) && nameOf(target).toLowerCase().startsWith(stemOf(url));
  if ([HEX_HASH, MIXED_HASH].some((hash) => !hashed(url, hash) && hashed(target, hash))) return true;
  const [asked, given] = [url, target].map((address) => VERSION.exec(address)?.[0].replace(/^\D+/, ''));
  // No version, or less of one (`@3.1` for `@3.1.9`): its owner points it at the newest
  return given !== undefined && (asked === undefined || given.startsWith(`${asked}.`));
}

/** Types of a file that is no longer the one the page asks for: a page that says it is gone, mostly */
const isPage = (type: string | null): boolean => /^(?:text\/html|application\/xhtml\+xml)\b/i.test(type ?? '');

const extensionOf = (url: string): string | undefined => /\.([a-z0-9]{2,5})$/i.exec(new URL(url).pathname)?.[1]?.toLowerCase();

/**
 * Whether the page should name the target instead. Not when the target is
 * chosen for the one who asks, or is not the file: a home page in place of an
 * image is not an address to write there.
 */
function shouldNameTarget(context: AuditContext, { url, kind }: PageFile, target: string, answer: FileAnswer): boolean {
  if (isPage(answer.contentType) || SIGNED.test(target)) return false;
  // Another company's service, not a file: a favicon or font API sends each request to a machine of its choice
  if (extensionOf(url) === undefined && leadsToAnotherSite(context, url)) return false;
  if (answer.contentType === null && extensionOf(url) !== undefined && extensionOf(target) === undefined) return false;
  if (isOneBuild(url, target, kind)) return false;
  // An image service that answers this client with another format
  return !(kind === 'image' && new URL(url).pathname.replace(/\.\w+$/, '') === new URL(target).pathname.replace(/\.\w+$/, '') && new URL(url).host === new URL(target).host && extensionOf(url) !== extensionOf(target));
}

/**
 * Rule: a file whose address redirects once (advisory)
 *
 * Chrome for Developers, "Avoid multiple page redirects"
 * (https://developer.chrome.com/docs/lighthouse/performance/redirects): a
 * redirect "can delay the loading of the resource by hundreds of
 * milliseconds"; "Point links to flagged resources to the resources' current
 * locations."
 *
 * Only addresses in the HTML, which the site can change: what a script or a
 * style sheet asks for is `redirect-resource-chain`'s to tell apart. A file
 * that redirects twice or more is that rule's too, one that does not load is
 * `redirect-resource-broken`'s, and an `http:` file on an `https:` page is
 * `security-mixed-content`'s, so no file is reported twice.
 */
export const resourceOnceRule = defineRule({
  id: ID,
  name: 'File Addresses Without a Redirect',
  description: 'Notes images, scripts and stylesheets whose address in the HTML has permanently moved, one redirect away',
  category: 'redirect',
  weight: 1,
  advisory: true,
  run: (context: AuditContext) => {
    const answers = context.fileCheck?.results;
    if (!answers) return notMeasured(ID, 'This run did not ask for the files of its pages', undefined, 'not-applicable');

    const secure = finalUrlOf(context).startsWith('https:');
    const chained = new Set(resourceRequests(context.assets ?? []).flatMap(({ url, loop, asset }) => (loop || asset.redirectChain.length >= 2 ? [url] : [])));
    const known: Array<PageFile & { answer: FileAnswer }> = [];
    let unknown = 0;
    /** Of those, the ones that answered that they are not there: another rule's to report */
    let broken = 0;
    for (const file of pageFiles(context)) {
      if (file.rendered) continue;
      const answer = answers.get(file.url);
      // A size of an image that no screen loads: left alone, not a gap
      if (file.unasked && (!answer || answer.check === 'not-checked')) continue;
      if (answer?.check !== 'ok' || answer.redirects === null) {
        unknown++;
        if (answer?.check === 'broken') broken++;
      } else known.push({ ...file, answer });
    }
    const moved = known.flatMap((file) => {
      const { url, kind, answer } = file;
      const { redirects, redirectStatus, redirectsTo } = answer;
      if (redirects !== 1 || redirectsTo === null || !MOVED_FOR_GOOD.has(redirectStatus)) return [];
      if (chained.has(url) || (secure && url.startsWith('http:')) || !shouldNameTarget(context, file, redirectsTo, answer)) return [];
      return [{ url, kind, redirectsTo, redirectStatus }];
    });

    // For redirect-resource-chain to judge; without a render nothing else says there are some
    const longer = known.filter(({ answer }) => answer.redirects! > 1).length;
    const details = { filesChecked: known.length, ...(longer > 0 && { redirectedMoreThanOnce: longer }), ...(unknown > 0 && { filesNotKnown: unknown }) };
    if (moved.length > 0) {
      const one = moved[0]!;
      return warn(ID, `${counted(moved.length, 'file')} in the HTML ${agree(moved.length, 'has', 'have')} permanently moved, so a first visit asks for ${agree(moved.length, 'it', 'them')} twice: ${one.url} redirects to ${one.redirectsTo}`, {
        ...details,
        redirectedCount: moved.length,
        resources: moved.slice(0, MAX_LISTED),
        recommendation: 'Write the address each file has now in the HTML',
      });
    }
    // One unknown file is enough: it may be the one that moved
    if (unknown > broken || (unknown > 0 && known.length === 0)) {
      const checked = known.length === 0 ? '' : `. Of the ${counted(known.length, 'file')} that did, none has permanently moved`;
      return notMeasured(ID, `Not checked: ${counted(unknown, 'file')} of this page gave no answer that says whether ${agree(unknown, 'it redirects', 'they redirect')}${checked}`, details, 'could-not-verify');
    }
    return pass(ID, known.length === 0 ? 'The HTML names no images, scripts or stylesheets' : `No file in the HTML has permanently moved to another address${unknown > 0 ? ` (${counted(unknown, 'more file')} ${agree(unknown, 'does', 'do')} not load)` : ''}`, details);
  },
});
