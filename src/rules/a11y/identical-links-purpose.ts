import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { baseUrlOf } from '../../crawler/url-filter.js';
import { linkName } from './visible-text.js';
import { agree, counted } from '../count.js';

/** Case and punctuation do not tell two links apart; letters of any script do */
function normalise(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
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
    const byText = new Map<string, Set<string>>();

    $('a[href]').each((_, el) => {
      const $el = $(el);
      const name = linkName($, el);
      if (!name) return;

      const href = $el.attr('href')?.trim();
      if (!href || href.startsWith('#')) return;

      // `/docs` and `/docs/` are the same page, and a differing fragment is
      // usually a position within one rather than a separate destination.
      let destination = href;
      try {
        destination = new URL(href, base).href;
      } catch {
        // An href that does not parse is compared as written
      }
      destination = destination.replace(/#.*$/, '').replace(/\/+$/, '') || '/';

      const key = normalise(name);
      if (!key) return;
      if (!byText.has(key)) byText.set(key, new Set());
      byText.get(key)!.add(destination);
    });

    const ambiguous = Array.from(byText)
      .filter(([, hrefs]) => hrefs.size > 1)
      .map(([text, hrefs]) => ({
        text,
        destinations: Array.from(hrefs).slice(0, 5),
        count: hrefs.size,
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
