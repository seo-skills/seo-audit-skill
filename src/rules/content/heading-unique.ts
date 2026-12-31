import type { AuditContext } from '../../types.js';
import { countedUnder, defineRule, pass, warn } from '../define-rule.js';
import { counted } from '../count.js';
import { inTemplate } from '../../crawler/image-source.js';
import { neverTogether, someScreensOf } from '../images/css-box.js';
import { headingText, isForNobody } from './utils/heading-text.js';
import { inMainContent } from './utils/text-extractor.js';
import { visibleText } from '../a11y/visible-text.js';

interface DuplicateInfo {
  text: string;
  count: number;
  levels: number[];
}

/** `hidden md:block` and `md:hidden`: one block written twice, of which each screen shows one. Elementor names the screens it hides a block on, others the one it is for: `layout__mobile-view` */
const HIDDEN_BY_DEFAULT = /(?:^|\s)(?:hidden|(?:elementor-)?hidden-(?:mobile|phone)|[\w-]*[_-]desktop-view)(?:\s|$)/;
const HIDDEN_FROM_A_WIDTH = /(?:^|\s)(?:(?:sm|md|lg|xl|2xl):hidden|elementor-hidden-(?:desktop|laptop)|hidden-(?:tablet|lap|laptop|desk|desktop)-and-up|[\w-]*[_-]mobile-view)(?:\s|$)/;
const FROM_TABLETS_UP = /(?:^|\s)hidden-tablet-and-up(?:\s|$)/;
const ON_PHONES = /(?:^|\s)hidden-phone(?:\s|$)/;

/**
 * Rule: Check heading text is unique (warn if duplicates)
 */
export const contentUniqueRule = defineRule({
  id: 'content-heading-unique',
  name: 'Unique Heading Content',
  description: 'Checks that heading text is unique across the document',
  category: 'content',
  weight: 1,
  run: async (context: AuditContext) => {
    const { $ } = context;
    const headingTexts: Map<string, { count: number; levels: number[] }> =
      new Map();

    const inBoxOf = (el: Parameters<typeof $>[0], width: RegExp): boolean =>
      [el, ...$(el).parents('[class*="hidden"], [class*="-view"]').toArray()].some((box) => width.test($(box).attr('class') ?? ''));
    /** Headings only narrow screens show, and those only wide ones do */
    const narrow = new Set<string>();
    const wide = new Set<string>();
    /** By text, the screens of the counted headings the page's own CSS shows on some only, until a twin shown on others is found */
    const single = new Map<string, string[]>();

    $('h1, h2, h3, h4, h5, h6').each((_, el) => {
      // A sidebar or footer repeats the titles of the page it stands beside
      if (el.tagName?.toLowerCase() !== 'h1' && !inMainContent($, el)) return;
      // Not on the page until a script copies it out
      if (inTemplate(el)) return;
      // The first line of a table of contents, a copy of the H1 for the script alone
      if (isForNobody($, el)) return;
      // Hidden from tablets up, and on phones: no screen is left
      if (inBoxOf(el, FROM_TABLETS_UP) && inBoxOf(el, ON_PHONES)) return;
      const tagName = el.tagName?.toLowerCase() || '';
      const level = parseInt(tagName.replace('h', ''), 10);
      const text = visibleText(headingText($, el)).toLowerCase();

      if (text) {
        const shown = inBoxOf(el, HIDDEN_FROM_A_WIDTH) ? narrow : inBoxOf(el, HIDDEN_BY_DEFAULT) ? wide : null;
        if (shown) {
          const twin = shown === narrow ? wide : narrow;
          const twinShown = twin.has(text) && !shown.has(text);
          shown.add(text);
          if (twinShown) return;
        }
        const screens = someScreensOf($, el);
        if (screens) {
          const alike = single.get(text) ?? [];
          const twin = alike.findIndex((others) => neverTogether(others, screens));
          if (twin !== -1) {
            alike.splice(twin, 1);
            return;
          }
          alike.push(screens);
          single.set(text, alike);
        }
        const existing = headingTexts.get(text);
        if (existing) {
          existing.count++;
          existing.levels.push(level);
        } else {
          headingTexts.set(text, { count: 1, levels: [level] });
        }
      }
    });

    if (headingTexts.size === 0) {
      return pass('content-heading-unique', 'No headings found to check', {
        headingCount: 0,
      });
    }

    const duplicates: DuplicateInfo[] = [];
    headingTexts.forEach((info, text) => {
      if (info.count > 1) {
        duplicates.push({
          text: text.substring(0, 50) + (text.length > 50 ? '...' : ''),
          count: info.count,
          levels: info.levels,
        });
      }
    });

    if (duplicates.length > 0) {
      if (duplicates.every((d) => d.levels.every((level) => level === 1))) {
        return countedUnder('content-heading-unique', 'core-h1-single', 'The page repeats its H1', {
          uniqueHeadings: headingTexts.size,
          duplicateCount: duplicates.length,
          duplicates,
        });
      }
      const totalDuplicates = duplicates.reduce((sum, d) => sum + d.count, 0);
      return warn(
        'content-heading-unique',
        `Found ${counted(duplicates.length, 'duplicate heading text')} (${totalDuplicates} total occurrences)`,
        {
          uniqueHeadings: headingTexts.size,
          duplicateCount: duplicates.length,
          duplicates,
        }
      );
    }

    return pass(
      'content-heading-unique',
      `All ${headingTexts.size} headings have unique content`,
      {
        uniqueHeadings: headingTexts.size,
        duplicateCount: 0,
      }
    );
  },
});
