import type { AuditContext } from '../../types.js';
import { defineRule, pass, fail } from '../define-rule.js';
import { movedFromHeadNote, outsideHead } from '../htmlval/head-source.js';
import { counted } from '../count.js';

/**
 * Position is judged by where the tag was written. A canonical written in
 * the head source after something closed the head early is parsed into
 * <body> too, but that mistake is the break's, and htmlval-invalid-head fails
 * for it; counting it here as well would charge one mistake twice.
 */
const isCanonical = (rel: string | undefined) => (rel ?? '').toLowerCase().split(/\s+/).includes('canonical');

export const canonicalOutsideHeadRule = defineRule({
  id: 'core-canonical-outside-head',
  name: 'Canonical Outside Head',
  description: 'Checks that no <link rel="canonical"> element is written outside the <head>',
  category: 'core',
  weight: 8,
  run: async (context: AuditContext) => {
    const { $ } = context;
    const { movedFromHead, writtenInBody } = outsideHead(context, 'link');
    const canonical = (elements: typeof writtenInBody) => elements.filter((el) => isCanonical($(el).attr('rel')));

    const moved = canonical(movedFromHead).length;
    const note = moved > 0 ? { afterHeadBreak: movedFromHeadNote(context, moved, moved === 1 ? 'canonical' : 'canonicals') } : {};
    const outsideHrefs = canonical(writtenInBody).map((el) => $(el).attr('href')?.trim() || '(no href)');

    if (outsideHrefs.length === 0) {
      return pass(
        'core-canonical-outside-head',
        'No canonical element outside the <head>',
        { outsideHead: 0, ...note }
      );
    }

    return fail(
      'core-canonical-outside-head',
      `${counted(outsideHrefs.length, 'canonical element')} found outside the <head>: ${outsideHrefs.join(', ')}`,
      {
        outsideHead: outsideHrefs.length,
        hrefs: outsideHrefs,
        ...note,
        impact: 'Canonical elements outside the <head> are ignored by search engines',
        recommendation: 'Move the <link rel="canonical"> element into the <head>',
      }
    );
  },
});
