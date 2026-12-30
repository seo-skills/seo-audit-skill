import { movedFromHeadNote, outsideHead } from './head-source.js';
import type { AuditContext } from '../../types.js';
import { defineRule, pass, fail } from '../define-rule.js';
import { DOCUMENT_TITLE } from '../document-title.js';
import { counted } from '../count.js';

export const titleOutsideHeadRule = defineRule({
  id: 'htmlval-title-outside-head',
  name: 'Title Element Inside Head',
  description: 'Checks that no <title> element appears outside of <head>',
  category: 'htmlval',
  weight: 12,
  run: async (context: AuditContext) => {
    const { $ } = context;

    // A title written in the head after something closed it is parsed into
    // <body> too, but htmlval-invalid-head charges that break
    const titles = outsideHead(context, 'title');
    const outsideTitles = $(titles.writtenInBody)
      .filter(DOCUMENT_TITLE)
      .toArray()
      .map((el) => $(el).text().trim());
    const moved = $(titles.movedFromHead).filter(DOCUMENT_TITLE).length;

    if (outsideTitles.length === 0) {
      return pass(
        'htmlval-title-outside-head',
        $(DOCUMENT_TITLE).length === 0
          ? 'No <title> element found (checked by core-title-present)'
          : 'All <title> elements are inside <head>',
        { count: $(DOCUMENT_TITLE).length, ...(moved > 0 && { afterHeadBreak: movedFromHeadNote(context, moved, 'title') }) }
      );
    }

    return fail(
      'htmlval-title-outside-head',
      `Found ${counted(outsideTitles.length, '<title> element')} outside of <head>. Search engines may ignore a title that is not in <head>`,
      { count: outsideTitles.length, titles: outsideTitles }
    );
  },
});
