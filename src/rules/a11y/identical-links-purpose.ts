import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { baseUrlOf } from '../../crawler/url-filter.js';
import { linkName } from './visible-text.js';
import { agree, counted } from '../count.js';
import { observedRedirectEnd } from '../../site/first-hops.js';
import { isTrackingParam } from '../url/tracking-params.js';

/** What a name of code starts with: `<title>`, `</title>`, `@media`, `::before`, `.class`, `--color`, `$el` */
const CODE_START = /^(?:<\/?|[@#$&~]|::?|\.|--?)(?=[\p{L}\p{N}])/u;
/** What one ends with: `C++`, `C#`, `map()` */
const CODE_END = /(?<=[\p{L}\p{N}])(?:\+\+?|#|\(\))$/u;

/**
 * Case and punctuation do not tell two links apart ("Read more" and "Read
 * more…"); letters of any script do, and so do the signs that are part of a
 * name of code: `<title>` is another page than "title".
 */
function normalise(text: string): string {
  return text
    .toLowerCase()
    .split(/\s+/)
    .map((word) => {
      const written = word.replace(/^["'\u201c\u2018(]+|["'\u201d\u2019,;.!?\u2026]+$/gu, '');
      const words = written.replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
      if (!words) return '';
      const start = written.match(CODE_START)?.[0] ?? '';
      const end = start.startsWith('<') && written.endsWith('>') ? '>' : (written.match(CODE_END)?.[0] ?? '');
      return `${start}${words}${end}`;
    })
    .filter(Boolean)
    .join(' ');
}

/** What a telephone number is written with to be read easily: `tel:0850 255-18 39` calls `tel:08502551839` */
const NUMBER_SPACING = /(?:%20|[\s().\-/])+/g;

/**
 * The page an address leads to, and the form to compare it by. Tracking
 * parameters (`utm_source`, `ref`) say where a click came from, and `http:`
 * is the page `https:` is; a redirect the crawl met ends where it sent the
 * crawl.
 */
function destinationOf(href: string, base: string, site: AuditContext['site']): { shown: string; same: string } {
  // `/docs` and `/docs/` are the same page, and a differing fragment is
  // usually a position within one rather than a separate destination.
  const bare = (address: string) => address.replace(/#.*$/, '').replace(/\/+$/, '') || '/';
  try {
    const url = new URL(href, base);
    if (url.protocol === 'tel:') return { shown: url.href, same: url.href.replace(NUMBER_SPACING, '') };
    url.hash = '';
    const end = observedRedirectEnd(site, url.href);
    const known = end && !end.loop ? end.finalUrl : site?.redirectTargetByUrl?.get(site.normalize(url.href));
    const final = known ? new URL(known, url) : url;
    final.hash = '';
    const shown = bare(final.href);
    for (const name of [...final.searchParams.keys()]) if (isTrackingParam(name)) final.searchParams.delete(name);
    // Written again whether or not a parameter went, so `%20` and `+` compare alike
    if (final.search) final.search = final.searchParams.toString();
    return { shown, same: bare(final.href).replace(/^http:/, 'https:') };
  } catch {
    // An href that does not parse is compared as written
    return { shown: bare(href), same: bare(href) };
  }
}

/**
 * Rule: Check that identical link text leads to the same place
 *
 * Screen reader users can list every link on a page out of context. Two links
 * reading "read more" that go to different articles are indistinguishable in
 * that list, so there is no way to choose between them. A link around an
 * image is called by the image's alt text, so it is compared by it.
 */
export const identicalLinksPurposeRule = defineRule({
  id: 'a11y-identical-links-purpose',
  name: 'Identical Links Same Purpose',
  description: 'Checks that links sharing the same text point to the same destination',
  category: 'a11y',
  weight: 4,
  run: (context: AuditContext) => {
    const { $, url } = context;

    const base = baseUrlOf(context);
    /** By the compared form of the name: the name as the page writes it, and each destination by its compared form */
    const byText = new Map<string, { text: string; to: Map<string, string> }>();

    $('a[href]').each((_, el) => {
      const $el = $(el);
      const name = linkName($, el);
      if (!name) return;

      const href = $el.attr('href')?.trim();
      if (!href || href.startsWith('#')) return;

      const key = normalise(name);
      if (!key) return;
      const { shown, same } = destinationOf(href, base, context.site);
      if (!byText.has(key)) byText.set(key, { text: name.replace(/\s+/g, ' '), to: new Map() });
      const { to } = byText.get(key)!;
      if (!to.has(same)) to.set(same, shown);
    });

    const ambiguous = Array.from(byText.values())
      .filter(({ to }) => to.size > 1)
      .map(({ text, to }) => ({
        text,
        destinations: Array.from(to.values()).slice(0, 5),
        count: to.size,
      }));

    const details = { url, ambiguous };

    if (ambiguous.length > 0) {
      return warn(
        'a11y-identical-links-purpose',
        `${counted(ambiguous.length, 'link text')} ${agree(ambiguous.length, 'points', 'point')} to different destinations: ${ambiguous
          .map((a) => `"${a.text}" (${a.count} targets)`)
          .join(', ')}`,
        details
      );
    }

    return pass('a11y-identical-links-purpose', 'Links with identical text share a destination', details);
  },
});
