import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { counted, every } from '../count.js';

/** A fragment as an id may spell it; one that is no valid percent-encoding stands as it is */
function decoded(fragment: string): string {
  try {
    return decodeURIComponent(fragment);
  } catch {
    return fragment;
  }
}

/**
 * Rule: Check for broken fragment (anchor) links
 *
 * Internal links with a fragment identifier (e.g. #section) should reference
 * an element that actually exists on the page. Broken fragments create a poor
 * user experience because the browser cannot scroll to the expected section.
 * Search engines may also treat these as low-quality signals.
 */
export const brokenFragmentRule = defineRule({
  id: 'links-broken-fragment',
  name: 'No Broken Fragment Links',
  description: 'Checks that internal fragment links (#id) reference existing elements on the page',
  category: 'links',
  weight: 6,
  run: (context: AuditContext) => {
    const { links, $ } = context;

    let pageUrl: URL;
    try {
      // Same-page links name the URL that served the page
      pageUrl = new URL(finalUrlOf(context));
    } catch {
      return pass(
        'links-broken-fragment',
        'Could not parse page URL, skipping fragment check',
      );
    }

    // Collect same-page links that contain a fragment
    const fragmentLinks: Array<{ href: string; fragment: string }> = [];

    for (const link of links) {
      if (!link.isInternal) continue;

      const hashIdx = link.href.indexOf('#');
      if (hashIdx === -1) continue;

      const fragment = link.href.slice(hashIdx + 1);
      // Skip bare "#" (handled by other rules) and empty fragments
      if (!fragment) continue;

      // Only validate fragments for same-page links
      try {
        const linkUrl = new URL(link.href);
        const isSamePage =
          linkUrl.host === pageUrl.host &&
          linkUrl.pathname === pageUrl.pathname &&
          linkUrl.search === pageUrl.search;

        if (isSamePage) {
          fragmentLinks.push({ href: link.href, fragment });
        }
      } catch {
        // If the href is just "#something", treat it as same-page
        if (link.href.startsWith('#')) {
          fragmentLinks.push({ href: link.href, fragment });
        }
      }
    }

    if (fragmentLinks.length === 0) {
      return pass(
        'links-broken-fragment',
        'No same-page fragment links found to check',
        { fragmentLinksChecked: 0 }
      );
    }

    // De-duplicate fragments to avoid checking the same ID multiple times
    const uniqueFragments = [...new Set(fragmentLinks.map((f) => f.fragment))];
    // What a browser scrolls to (HTML, "find a potential indicated element"):
    // an element with that id, or an `a` with that name
    const targets = new Set<string>();
    $('[id], a[name]').each((_, el) => {
      const { id, name } = el.attribs;
      if (id) targets.add(id);
      if (el.tagName === 'a' && name) targets.add(name);
    });
    const brokenFragments: string[] = [];

    for (const fragment of uniqueFragments) {
      // `#section:~:text=words` names the section and words to highlight
      const name = fragment.split(':~:')[0];
      // `#top`, in any case, is the top of the document where no element has that id
      if (!name || targets.has(name) || targets.has(decoded(name)) || decoded(name).toLowerCase() === 'top') continue;
      brokenFragments.push(fragment);
    }

    if (brokenFragments.length > 0) {
      // Map broken fragments back to the full hrefs for actionable details
      const brokenLinks = fragmentLinks
        .filter((f) => brokenFragments.includes(f.fragment))
        .slice(0, 5);

      return warn(
        'links-broken-fragment',
        `Found ${counted(brokenFragments.length, 'fragment link')} pointing to non-existent IDs`,
        {
          brokenCount: brokenFragments.length,
          totalFragmentLinks: fragmentLinks.length,
          brokenFragments: brokenFragments.slice(0, 5),
          brokenLinks: brokenLinks.map((l) => ({
            href: l.href,
            fragment: l.fragment,
          })),
          recommendation:
            'Add matching id attributes to target elements or update the fragment references',
        }
      );
    }

    return pass(
      'links-broken-fragment',
      `${every(fragmentLinks.length, 'same-page fragment link')} ${fragmentLinks.length === 1 ? 'has a matching ID' : 'have matching IDs'}`,
      { fragmentLinksChecked: fragmentLinks.length }
    );
  },
});
