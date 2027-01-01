import type { Cheerio } from 'cheerio';
import type { Element } from 'domhandler';
import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { agree, counted, every } from '../count.js';
import { isLayoutTable, own } from './pager-table.js';
import { quoted, visibleText } from './visible-text.js';

/**
 * Rule: Check data tables are captioned properly
 *
 * A caption is how a screen reader user decides whether a table is worth
 * exploring. A full-width first row styled to look like a title serves sighted
 * users only — to assistive technology it is just a data row. A name given
 * with `aria-label` or `aria-labelledby` is read out as a caption is, and the
 * HTML Standard names the `<figcaption>` of a figure around the table as another.
 */
export const tableCaptionRule = defineRule({
  id: 'a11y-table-caption',
  name: 'Table Captions',
  description: 'Checks that data tables use <caption> rather than a spanning cell',
  category: 'a11y',
  weight: 3,
  run: (context: AuditContext) => {
    const { $, url } = context;

    const issues: { problem: string; detail: string }[] = [];
    let dataTables = 0;

    $('table').each((_, el) => {
      const $table = $(el);
      // Layout tables carry no data semantics and need no caption.
      if (isLayoutTable($, $table)) return;

      const $rows = own($, $table, 'tr');
      const rows = $rows.length;
      const cols = $rows.first().children().length;
      // Below this size a "table" is usually layout scaffolding.
      if (rows < 2 || cols < 2) return;
      dataTables++;

      const hasCaption = $table.children('caption').text().trim().length > 0;
      const labelledBy = ($table.attr('aria-labelledby') ?? '').split(/\s+/).filter(Boolean);
      const named =
        hasCaption ||
        captionedFigure($table) ||
        visibleText($table.attr('aria-label')) !== '' ||
        labelledBy.some((id) => visibleText($(`[id="${quoted(id)}"]`).first().text()) !== '');

      // A first row whose only cell spans the table is a caption in disguise.
      const $firstRowCells = $rows.first().children();
      const spanning =
        $firstRowCells.length === 1 && Number($firstRowCells.first().attr('colspan') ?? 0) > 1;

      if (!named && spanning) {
        issues.push({ problem: 'fake-caption', detail: 'first row spans the table instead of using <caption>' });
      } else if (!named) {
        issues.push({ problem: 'no-caption', detail: `${rows}x${cols} data table has no <caption>` });
      }

      const summary = $table.attr('summary')?.trim();
      if (summary && hasCaption && normaliseText(summary) === normaliseText($table.children('caption').text())) {
        issues.push({ problem: 'duplicate-summary', detail: 'summary attribute repeats the caption' });
      }
    });

    const details = { url, dataTables, issues };

    if (issues.length > 0) {
      return warn(
        'a11y-table-caption',
        `${issues.length} of ${counted(dataTables, 'data table')} ${agree(issues.length, 'has', 'have')} caption problems`,
        details
      );
    }

    return pass(
      'a11y-table-caption',
      dataTables > 0 ? `${every(dataTables, 'data table')} ${agree(dataTables, 'has', 'have')} a caption or a name` : 'No data tables on the page',
      details
    );
  },
});

/** Whether a `<figure>` holds this table alone and says in its `<figcaption>` what it is */
function captionedFigure($table: Cheerio<Element>): boolean {
  const figure = $table.closest('figure');
  return figure.find('table').length === 1 && visibleText(figure.find('figcaption').first().text()) !== '';
}

function normaliseText(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').trim();
}
