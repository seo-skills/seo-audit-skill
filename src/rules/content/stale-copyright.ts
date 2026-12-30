import type { AuditContext } from '../../types.js';
import type { CheerioAPI } from 'cheerio';
import { defineRule, pass, warn } from '../define-rule.js';
import { writtenText } from './utils/text-extractor.js';

/**
 * A copyright marker followed by a year, or by a range whose end year counts.
 * "2018-present" ends this year. The owner may stand between them: "© Inter IKEA Systems B.V 1999-2026".
 */
const COPYRIGHT = /(?:©|\(c\)|copyright)([^©\d]{0,60}?)(?<!\d)((?:19|20)\d{2})(?!\d)(?:\s*[-–—]\s*(\d{4}|(?:present|now|today|current|heute|günümüz|bugün|hoy|oggi|aujourd['’]hui)(?!\p{L})))?/giu;
/** "© Acme. Since 1985": the year the company began */
const BEGAN = /\b(?:since|est|established|founded|seit|gegründet|depuis|desde|dal|sinds)\b/i;

const FOOTER = 'footer, [role="contentinfo"]';
/** `footer`, `site-footer`, `footer-bottom`; `card-footer` ends a card */
const NAMES_FOOTER = /(?:^|\s)(?:(?:site|page|main|global|web|desktop|mobile)[-_]+)?footer(?=$|\s|[-_])/i;

/** The text of the page's footer, also where the template built it from a `<div>` */
function footerText($: CheerioAPI): string {
  const named = $('[class*="footer" i], [id*="footer" i]').filter(
    (_, el) => NAMES_FOOTER.test($(el).attr('class') ?? '') || NAMES_FOOTER.test($(el).attr('id') ?? '')
  );
  const boxes = new Set([...$(FOOTER).get(), ...named.not('body, html, script, style').filter((_, el) => $(el).closest('main, article').length === 0 && $(el).find('main, h1').length === 0).get()]);
  return [...boxes]
    .filter((el) => !$(el).parents().toArray().some((parent) => boxes.has(parent)))
    .map((el) => writtenText($, el))
    .join('\n');
}

/**
 * Rule: Stale footer copyright year
 *
 * An old year in the footer is a cheap signal the site has not been touched.
 * Body copy that mentions a year is left alone; only the footer is read: the
 * element, role=contentinfo, or a box named footer that no other content holds.
 */
export const staleCopyrightRule = defineRule({
  id: 'content-stale-copyright',
  name: 'Stale Copyright Year',
  description: 'Warns when the copyright year in the footer has not been updated',
  category: 'content',
  weight: 2,
  run: (context: AuditContext) => {
    const currentYear = new Date(context.now ?? Date.now()).getFullYear();
    const footer = footerText(context.$);
    const years: number[] = [];

    for (const match of footer.matchAll(COPYRIGHT)) {
      if (BEGAN.test(match[1])) continue;
      years.push(match[3] && !/^\d/.test(match[3]) ? currentYear : Number(match[3] ?? match[2]));
    }

    if (years.length === 0) {
      return pass('content-stale-copyright', 'No footer copyright year to compare', {
        currentYear,
        years: [],
      });
    }

    const stale = years.filter((year) => year < currentYear);
    if (stale.length === 0) {
      return pass('content-stale-copyright', `Footer copyright year is current (${currentYear})`, {
        currentYear,
        years,
      });
    }

    return warn(
      'content-stale-copyright',
      `Footer copyright year ${stale.join(', ')} is behind ${currentYear}`,
      {
        currentYear,
        years,
        recommendation: `Update the footer copyright to ${currentYear}.`,
      }
    );
  },
});
