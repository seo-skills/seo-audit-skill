import { advisedAddress } from '../../shared/advised-address.js';
import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';
import { pageStatus } from '../../site/groups.js';
import { isNoindex } from '../../pages/indexability.js';
import { urlServiceFor } from '../../net/url-service.js';
import { knownRedirect } from '../known-redirect.js';

/**
 * Normalize a URL for comparison by lowercasing and removing trailing slashes.
 */
function normalizeUrl(url: string): string {
  try {
    const parsed = new URL(url);
    // `?a=1&b=2` and `?b=2&a=1` are one address
    parsed.searchParams.sort();
    return parsed.href.replace(/\/$/, '').toLowerCase();
  } catch {
    return url.replace(/\/$/, '').toLowerCase();
  }
}

/** Whether the run already saw an address answer with an error; false when nobody asked it */
async function knownError(context: AuditContext, url: string): Promise<boolean> {
  const { site } = context;
  const info = site?.pages?.get(site.normalize(url));
  const { first, end } = await urlServiceFor(context).known(url);
  const asked = [first, end].find((answer) => answer !== undefined && !answer.rateLimited);
  return ((info && pageStatus(info)) ?? asked?.status ?? 0) >= 400;
}

/** Whether this page's own address is kept out of the index, so no canonical should name it */
function isKeptOut(context: AuditContext): boolean {
  const { site } = context;
  return isNoindex(context) || site?.pages?.get(site.normalize(finalUrlOf(context)))?.disallowed === true;
}

/**
 * Rule: Canonicalized page (advisory note)
 *
 * Notes when a page's canonical names another URL. That is a statement, not
 * a fault: the page asks search engines to index the other URL instead
 * (Google Search Central, "How to specify a canonical URL"), which is right
 * for a print view or a filtered listing and wrong for a page meant to rank.
 * Only the site owner knows which, so the note never moves the score, and its
 * worst result is a warning, so a `fail_ci` gate on it cannot fail.
 *
 * This rule's id once named a loop check, and kept it so existing config
 * overrides still resolve. Real loops (A names B, B names A) need both pages
 * and are reported by `crawl-canonical-loop`.
 */
export const canonicalLoopRule = defineRule({
  id: 'core-canonical-loop',
  name: 'Canonicalized Page',
  description: 'Notes a page whose canonical names another URL, so search engines index that URL instead; loops are crawl-canonical-loop',
  category: 'core',
  weight: 7,
  advisory: true,
  // A note for good: whether a page should be canonicalized elsewhere is the
  // site's decision, so this never joins the score
  informational: true,
  run: async (context: AuditContext) => {
    const { $ } = context;
    // Resolve against the document's base; compare with the URL that served
    // the page, which is what a self-reference names after a redirect
    const url = finalUrlOf(context);
    const base = baseUrlOf(context);

    const canonicalHref = $('link[rel="canonical"]').first().attr('href')?.trim();

    // No canonical tag
    if (!canonicalHref) {
      return pass(
        'core-canonical-loop',
        'No canonical tag present',
        { canonicalFound: false }
      );
    }

    // Resolve to absolute URL
    let canonicalUrl: URL;
    try {
      canonicalUrl = new URL(canonicalHref, base);
    } catch {
      return pass(
        'core-canonical-loop',
        'Canonical URL could not be parsed',
        { canonicalHref }
      );
    }

    const normalizedPage = normalizeUrl(url);
    const normalizedCanonical = normalizeUrl(canonicalUrl.href);

    // Self-referencing canonical is correct and expected
    if (normalizedPage === normalizedCanonical) {
      return pass(
        'core-canonical-loop',
        'Canonical is self-referencing (best practice)',
        {
          pageUrl: url,
          canonicalUrl: canonicalUrl.href,
          selfReferencing: true,
        }
      );
    }

    // A canonical that redirects names no page of its own: on
    // smashingmagazine.com /category/mobile/ names /categories/mobile/, which
    // redirects back to it
    if (context.urls && canonicalUrl.host === new URL(url).host) {
      // The question `crawl-canonical-redirect` asks: a run sends it once
      await context.urls.firstHop(canonicalUrl.href, context.signal);
    }
    const redirect = await knownRedirect(context, canonicalUrl.href);
    if (redirect) {
      const back = normalizeUrl(redirect.finalUrl) === normalizedPage;
      return warn(
        'core-canonical-loop',
        back
          ? `The canonical (${canonicalUrl.href}) redirects back to this page, so it names no other URL to index`
          : `Page is canonicalized to ${canonicalUrl.href}, which redirects to ${redirect.finalUrl}`,
        {
          pageUrl: url,
          canonicalUrl: canonicalUrl.href,
          selfReferencing: false,
          canonicalRedirectsTo: redirect.finalUrl,
          recommendation: back
            ? isKeptOut(context)
              ? `Serve the page at ${advisedAddress(canonicalUrl.href)} without redirecting: the address it redirects to is noindex or blocked by robots.txt.`
              : `Point the canonical at this page's own URL (${url}).`
            : (await knownError(context, redirect.finalUrl))
              ? `Point the canonical at this page: ${advisedAddress(redirect.finalUrl)} answers with an error.`
              : `Point the canonical at ${advisedAddress(redirect.finalUrl)}, or at this page if it should rank on its own.`,
        }
      );
    }

    // A note, not a fault: whether this page should fold into another is
    // the owner's call
    return warn(
      'core-canonical-loop',
      `Page is canonicalized to another URL (${canonicalUrl.href}); search engines index that URL instead of this one`,
      {
        pageUrl: url,
        canonicalUrl: canonicalUrl.href,
        selfReferencing: false,
        recommendation:
          'Nothing to fix if this page should fold into that URL. If this page should rank on its own, point its canonical at itself.',
      }
    );
  },
});
