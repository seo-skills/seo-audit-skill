import type { AuditContext } from '../../types.js';
import { defineRule, pass, fail } from '../define-rule.js';
import { baseUrlOf } from '../../crawler/url-filter.js';
import { addressChanges } from '../redirect/script-redirects.js';
import { counted } from '../count.js';

/** Loads the page the visitor is on again: there is no other address to link */
const RELOADS = /(?:window\s*\.\s*|document\s*\.\s*)?location\s*\.\s*reload\s*\([^)]*\)/g;

/** A part of the address set on its own: `location.search = '?page=2'` */
const SETS_PART = /(?<![\w$])location\s*\.\s*(?:search|pathname)\s*=(?!=)/;

/**
 * Whether an onclick attribute changes the address when it runs. Reading the
 * address (`navigator.clipboard.writeText(window.location.href)`) does not, nor
 * does a function it hands on for later, such as after a sign-in.
 */
function containsNavigation(onclick: string): boolean {
  const code = onclick.replace(RELOADS, '');
  const { onLoad, later } = addressChanges(code);
  // Named in a string alone, it is code that the handler runs: setTimeout("location.href='/x'", 0)
  return onLoad.length > 0 || SETS_PART.test(code) || (later === 0 && code.search(NAVIGATES) !== -1);
}

/**
 * Whether an href leads somewhere a crawler can follow: an http(s) URL once
 * resolved against the page, other than a bare `#fragment` of the page
 * itself. Empty, `javascript:` and fragment-only hrefs leave the onclick
 * handler as the only way to the target.
 */
function hasCrawlableHref(href: string | undefined, base: string): boolean {
  const value = href?.trim();
  if (!value || value.startsWith('#')) return false;
  try {
    const { protocol } = new URL(value, base);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

/** Where a handler changes the address: `location = `, `location.href = `, `location.assign(` */
const NAVIGATES = /(?<![\w$])location(?:\s*\.\s*href)?\s*=(?!=)\s*|(?<![\w$])location\s*\.\s*(?:assign|replace)\s*\(\s*/g;
/** An address written out in full, not one put together with a variable */
const WHOLE_ADDRESS = /^(['"])((?:(?!\1).)+)\1\s*(?=[;)}\n]|$)/;

/** A URL as links are compared: resolved, without its fragment and a last slash; undefined for none a crawler can follow */
function targetOf(url: string | undefined, base: string): string | undefined {
  if (!hasCrawlableHref(url, base)) return undefined;
  const target = new URL(url!.trim(), base);
  target.hash = '';
  return target.href.replace(/\/(?=$|\?)/, '');
}

/**
 * Whether the page links every address a handler goes to, somewhere: a card
 * whose title is a link, say, with the whole card made clickable. A crawler
 * follows the link. A handler that builds its address is told apart by the
 * quoted part not being all of it, and proves nothing.
 */
function linkedElsewhere(onclick: string, linked: Set<string>, base: string): boolean {
  const targets = [...onclick.matchAll(NAVIGATES)].map(({ index, 0: text }) => targetOf(WHOLE_ADDRESS.exec(onclick.slice(index + text.length))?.[2], base));
  return targets.length > 0 && targets.every((target) => target !== undefined && linked.has(target));
}

/**
 * Whether a link in or around an element leads where its onclick goes, as in
 * `<button onclick="window.location.href='/funding'"><a href="/funding">`:
 * a crawler follows the link, and the handler only makes the area larger.
 */
function linkGoesThere($: AuditContext['$'], el: Parameters<AuditContext['$']>[0], onclick: string, base: string): boolean {
  const resolved = (url: string | undefined): string | undefined => {
    if (!hasCrawlableHref(url, base)) return undefined;
    const target = new URL(url!.trim(), base);
    target.hash = '';
    return target.href;
  };
  const goesTo = new Set([...onclick.matchAll(/(['"])((?:(?!\1).)+)\1/g)].map((quoted) => resolved(quoted[2])));
  const node = $(el);
  return [...node.find('a[href]').toArray(), ...node.closest('a[href]').toArray()].some((link) => {
    const to = resolved($(link).attr('href'));
    return to !== undefined && goesTo.has(to);
  });
}

/**
 * Rule: Check for onclick-based navigation instead of proper href links
 *
 * Using onclick handlers on anchor tags or other elements for page navigation
 * makes those links invisible to search engine crawlers. Crawlers rely on
 * standard href attributes to discover pages. onclick-only navigation results
 * in orphaned pages that cannot be indexed.
 *
 * An `<a>` whose href a crawler can follow is fine whatever its onclick does.
 * Google, "Link best practices for Google"
 * (https://developers.google.com/search/docs/crawling-indexing/links-crawlable):
 * "Google can only crawl your link if it's an <a> HTML element ... with an
 * href attribute", and it lists `<a href="/products/category/shoes"
 * onclick="javascript:goTo('shoes')">` as one Google can parse. Lighthouse's
 * `crawlable-anchors` audit likewise flags anchors without a usable href.
 * So is another element that holds, or sits in, a link to the same address, and
 * any handler whose whole address another link of the page names.
 */
export const onclickRule = defineRule({
  id: 'links-onclick',
  name: 'No Onclick Navigation',
  description: 'Checks for elements using onclick handlers for navigation instead of proper href attributes',
  category: 'links',
  weight: 5,
  run: (context: AuditContext) => {
    const { $ } = context;
    const base = baseUrlOf(context);
    const found: Array<{ element: string; onclick: string; text: string }> = [];

    const linked = new Set($('a[href]').toArray().map((el) => targetOf($(el).attr('href'), base)).filter((url) => url !== undefined));

    // Check <a> elements with onclick containing navigation patterns, unless
    // a crawler can follow their href anyway
    $('a[onclick]').each((_i, el) => {
      const node = $(el);
      const onclick = node.attr('onclick') || '';
      if (containsNavigation(onclick) && !hasCrawlableHref(node.attr('href'), base) && !linkedElsewhere(onclick, linked, base)) {
        found.push({
          element: 'a',
          onclick: onclick.slice(0, 100),
          text: node.text().trim().slice(0, 80) || '[no text]',
        });
      }
    });

    // Check non-anchor elements that use onclick for navigation
    $('span[onclick], div[onclick], button[onclick]').each((_i, el) => {
      const node = $(el);
      const onclick = node.attr('onclick') || '';
      if (containsNavigation(onclick) && !linkGoesThere($, el, onclick, base) && !linkedElsewhere(onclick, linked, base)) {
        const tag = (el as unknown as { tagName: string }).tagName || 'unknown';
        found.push({
          element: tag,
          onclick: onclick.slice(0, 100),
          text: node.text().trim().slice(0, 80) || '[no text]',
        });
      }
    });

    if (found.length > 0) {
      return fail(
        'links-onclick',
        `Found ${counted(found.length, 'element')} using onclick for navigation`,
        {
          onclickNavCount: found.length,
          elements: found.slice(0, 10),
          recommendation:
            'Use proper <a href="..."> links for navigation so search engines can discover and index linked pages',
        }
      );
    }

    return pass(
      'links-onclick',
      'No onclick-based navigation detected',
    );
  },
});
