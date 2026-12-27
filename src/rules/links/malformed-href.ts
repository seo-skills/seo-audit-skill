import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';
import { baseUrlOf } from '../../crawler/url-filter.js';
import { agree, counted, every } from '../count.js';

const ID = 'links-malformed-href';
const LISTED = 10;

type Problem = 'no-scheme' | 'missing-colon' | 'slashes' | 'backslash';

const WHAT: Record<Problem, string> = {
  'no-scheme': 'starts with www. but has no https://',
  'missing-colon': 'has no colon after http or https',
  slashes: 'has the wrong number of slashes after the scheme',
  backslash: 'uses a backslash where a slash belongs',
};

/**
 * What is wrong with an href the URL parser still accepts, or null.
 *
 * The WHATWG URL Standard parses each of these without an error a visitor
 * sees, but not as the author meant:
 * - `www.example.com` and `http//example.com` have no scheme, so they resolve
 *   against the page (`/blog/www.example.com`);
 * - after `https:`, anything but two slashes is a validation error
 *   ("special-scheme-missing-following-solidus"): on an https page
 *   `https:/example.com` becomes the path `/example.com` on the same site,
 *   while `https:///example.com` and, on an http page, `https:/example.com`
 *   are repaired to `https://example.com/`;
 * - a backslash before the query or fragment is read as a slash in http(s)
 *   URLs ("invalid-reverse-solidus"), which tools that follow RFC 3986
 *   instead do not do. In the query and fragment it is kept as typed.
 */
export function hrefProblem(raw: string): Problem | null {
  const href = raw.trim();
  if (/^www\./i.test(href)) return 'no-scheme';
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(href)?.[1]?.toLowerCase();
  if (scheme !== undefined && scheme !== 'http' && scheme !== 'https') return null;
  if (scheme === undefined && /^https?\/\//i.test(href)) return 'missing-colon';
  if (/^[^?#]*\\/.test(href)) return 'backslash';
  if (scheme !== undefined && !/^https?:\/\/[^/]/i.test(href)) return 'slashes';
  return null;
}

/**
 * Rule: link addresses are written as URLs
 *
 * A link to `www.example.com` without `https://` goes to a path on the
 * current site, `https:/example.com` can too, and a backslash only works
 * because browsers read it as a slash. The page looks fine, and the link
 * leads somewhere other than intended, or nowhere for a tool that reads it
 * literally.
 */
export const malformedHrefRule = defineRule({
  id: ID,
  name: 'Malformed Link Addresses',
  description: 'Flags link hrefs that parse but are mistyped: www. without a scheme, a missing colon, wrong slashes after the scheme, or backslashes in the path',
  category: 'links',
  weight: 3,
  advisory: true,
  run: (context: AuditContext) => {
    const { $ } = context;
    const anchors = $('a[href]');
    if (anchors.length === 0) {
      return notMeasured(ID, 'No links on this page', undefined, 'not-applicable');
    }

    const malformed: Array<{ href: string; problem: Problem; text: string; resolvesTo?: string }> = [];
    anchors.each((_, el) => {
      const href = $(el).attr('href') ?? '';
      const problem = hrefProblem(href);
      if (!problem) return;
      let resolvesTo: string | undefined;
      try {
        // Where a browser takes it: against the served URL and any <base href>
        resolvesTo = new URL(href.trim(), baseUrlOf(context)).href;
      } catch {
        // Unparseable hrefs are links-invalid's to report
      }
      malformed.push({
        href: href.slice(0, 200),
        problem,
        text: $(el).text().trim().slice(0, 80) || '[no text]',
        ...(resolvesTo !== undefined && { resolvesTo }),
      });
    });

    if (malformed.length === 0) {
      return pass(ID, `${every(anchors.length, 'link address', 'link addresses')} ${anchors.length === 1 ? 'is' : 'are'} well formed`, { checked: anchors.length });
    }
    const first = malformed[0];
    const where = first.resolvesTo ? ` and leads to ${first.resolvesTo}` : '';
    return warn(ID, `${counted(malformed.length, 'link address', 'link addresses')} ${agree(malformed.length, 'is', 'are')} mistyped; first, "${first.href}" ${WHAT[first.problem]}${where}`, {
      checked: anchors.length,
      malformedCount: malformed.length,
      malformed: malformed.slice(0, LISTED),
      recommendation: 'Write each link as a full URL (https://example.com/page) or a path (/page), with forward slashes.',
    });
  },
});
