import type { AuditContext } from '../../types.js';
import { defineRule, notMeasured, pass, warn, withAllAddresses } from '../define-rule.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { counted, every } from '../count.js';

/** Broken fragments the details list */
const LISTED = 5;

/** A fragment as an id may spell it; one that is no valid percent-encoding stands as it is */
function decoded(fragment: string): string {
  try {
    return decodeURIComponent(fragment);
  } catch {
    return fragment;
  }
}

/**
 * The fragments that only empty, hidden links name, such as the
 * `<a href="#XWVXNQGG" style="display: none"></a>` a donation script fills:
 * nobody can follow them, so they are no links of the page yet.
 */
function placeholderFragments($: AuditContext['$']): Set<string> {
  const followed = new Map<string, boolean>();
  $('a[href*="#"]').each((_, el) => {
    const link = $(el);
    const { href, style = '', hidden } = el.attribs;
    const isHidden = hidden !== undefined || /(?:^|;)\s*display\s*:\s*none/i.test(style);
    const isEmpty = link.text().trim() === '' && link.children().length === 0;
    const fragment = href.trim().slice(href.trim().indexOf('#') + 1);
    followed.set(fragment, followed.get(fragment) === true || !(isHidden && isEmpty));
  });
  return new Set([...followed].filter(([, can]) => !can).map(([fragment]) => fragment));
}

/** An inline script that reads the fragment of the address: `location.hash`, jQuery's `$(location).attr('hash')`, a `hashchange` listener */
const READS_FRAGMENT = /\blocation\s*\.\s*hash\b(?!\s*=[^=])|\$\(\s*(?:window\.|document\.)?location\s*\)\s*\.\s*(?:attr|prop)\(\s*['"]hash['"]\s*\)|\bhashchange\b/;

/** A comparison of the fragment with one name, `location.hash === '#signup'`: it says nothing about the others */
const ONE_FRAGMENT = /\blocation\s*\.\s*hash\s*[!=]==?\s*(["'`])#?([^"'`]*)\1|(["'`])#?([^"'`]*)\3\s*[!=]==?\s*(?:window\.|document\.)?location\s*\.\s*hash\b/g;

/** Which of the page's fragments an inline script may answer: all of them, or those it names */
function fragmentsRead($: AuditContext['$']): (fragment: string) => boolean {
  const named = new Set<string>();
  for (const el of $('script:not([src])').toArray()) {
    const rest = $(el)
      .text()
      .replace(ONE_FRAGMENT, (_, _q, after?: string, _r?: string, before?: string) => {
        named.add(after ?? before ?? '');
        return ' ';
      });
    if (READS_FRAGMENT.test(rest)) return () => true;
  }
  return (fragment) => named.has(fragment);
}

/** `/portal/signup`, `!/about`: an address within a script's own pages, not the name of an element */
const ROUTE = /^!?\//;

/** Attributes by which a script knows its links: a filter, a video, a panel to open, the address it loads (`data-href`) */
const HANDLED = /^data-(?:[\w-]+-)?(?:filter|media|modal|toggle|target|lightbox|fancybox|popup|portal|href)$/;

/** The fragments an inline script picks links by (`a[href="#chat"]`), and those of links that carry an attribute a script acts on */
function fragmentsHandled($: AuditContext['$']): Set<string> {
  const names = new Set<string>();
  for (const el of $('script:not([src])').toArray()) {
    for (const [, name] of $(el).text().matchAll(/\[\s*href\s*[$*]?=\s*\\?["']?#([^"'\]\\]+)\\?["']?\s*\]/g)) names.add(name);
  }
  $('a[href*="#"]').each((_, el) => {
    if (Object.keys(el.attribs).some((name) => HANDLED.test(name))) names.add(el.attribs.href.trim().slice(el.attribs.href.trim().indexOf('#') + 1));
  });
  return names;
}

/** Names a script scrolls to: `<div data-anchor="puzzle-300">`, `<section data-name="contact">`. A link that carries its own name proves no target */
function scriptAnchors($: AuditContext['$']): Set<string> {
  const names = new Set<string>();
  $('body *:not(a)').each((_, el) => {
    for (const [name, value] of Object.entries(el.attribs)) if (/^data-(?:(?:[\w-]+-)?anchor(?:-(?:id|name))?|name|label)$/.test(name)) names.add(value.replace(/^#/, ''));
  });
  return names;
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
    const placeholders = placeholderFragments($);

    for (const link of links) {
      if (!link.isInternal) continue;

      const hashIdx = link.href.indexOf('#');
      if (hashIdx === -1) continue;

      const fragment = link.href.slice(hashIdx + 1);
      // Skip bare "#" (handled by other rules) and empty fragments
      if (!fragment || placeholders.has(fragment)) continue;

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
    const unmatched: string[] = [];

    for (const fragment of uniqueFragments) {
      // `#section:~:text=words` names the section and words to highlight
      const name = fragment.split(':~:')[0];
      // `#top`, in any case, is the top of the document where no element has that id
      if (!name || targets.has(name) || targets.has(decoded(name)) || decoded(name).toLowerCase() === 'top') continue;
      unmatched.push(fragment);
    }

    if (unmatched.length > 0) {
      // `/countries#A` opens the countries under A: the script, not an id, answers
      const isRead = fragmentsRead($);
      const anchors = scriptAnchors($);
      const handled = fragmentsHandled($);
      const unanswered = unmatched.filter((fragment) => !ROUTE.test(fragment) && !handled.has(fragment) && !isRead(fragment) && !anchors.has(fragment) && !anchors.has(decoded(fragment)));
      const brokenFragments = unanswered.length > 0 ? unanswered : unmatched;
      const byScript = unmatched.length - unanswered.length;
      // Map broken fragments back to the full hrefs for actionable details
      const brokenLinks = fragmentLinks
        .filter((f) => brokenFragments.includes(f.fragment))
        .slice(0, 5);

      const details = {
        brokenCount: brokenFragments.length,
        totalFragmentLinks: fragmentLinks.length,
        brokenFragments: brokenFragments.slice(0, LISTED),
        ...(byScript > 0 && { leftToScript: byScript }),
        brokenLinks: brokenLinks.map((l) => ({
          href: l.href,
          fragment: l.fragment,
        })),
      };
      if (unanswered.length === 0) {
        return notMeasured(
          'links-broken-fragment',
          `${counted(brokenFragments.length, 'fragment has', 'fragments have')} no matching ID, but a script of the page answers the link, or an element is marked as its anchor`,
          details,
          'could-not-verify'
        );
      }

      const found = warn('links-broken-fragment', `Found ${counted(brokenFragments.length, 'fragment link')} pointing to non-existent IDs`, {
        ...details,
        ...(!context.rendered$ && { note: 'Read from the HTML: a target a script adds later is seen only with --render' }),
        recommendation: 'Add matching id attributes to target elements or update the fragment references',
      });
      return withAllAddresses(found, brokenFragments, LISTED);
    }

    return pass(
      'links-broken-fragment',
      `${every(fragmentLinks.length, 'same-page fragment link')} ${fragmentLinks.length === 1 ? 'has a matching ID' : 'have matching IDs'}`,
      { fragmentLinksChecked: fragmentLinks.length }
    );
  },
});
