import type { Cheerio, CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail } from '../define-rule.js';
import { counted } from '../count.js';
import { visibleText } from './visible-text.js';
import { isLayoutTable, own } from './pager-table.js';

const SCOPES = new Set(['col', 'row', 'colgroup', 'rowgroup']);

/**
 * Whether `scope` can tie the cells of a table with spans to their headers:
 * every header has one, and the column headers do not start again below the
 * data, where the first ones would still reach. W3C's table tutorial marks up
 * irregular tables with `scope` alone, and asks for `id` and `headers` when
 * column headers change part of the way down (WAI tutorials, "Irregular
 * headers" and "Multi-level headers"; WCAG techniques H43 and H63).
 */
function scopeIsEnough($: CheerioAPI, $table: Cheerio<Element>): true | 'no scope' | 'headers start again' {
  let sawData = false;
  let again = false;
  for (const row of own($, $table, 'tr').toArray()) {
    const headers = $(row).children('th').toArray().filter((th) => !isEmptyCorner($, th));
    if (headers.some((th) => !SCOPES.has($(th).attr('scope')?.toLowerCase() ?? ''))) return 'no scope';
    if (sawData && headers.some((th) => /^col/i.test($(th).attr('scope') ?? ''))) again = true;
    if ($(row).children('td').toArray().some((td) => $(td).text().trim() !== '')) sawData = true;
  }
  return again ? 'headers start again' : true;
}

/** The empty cell where the row of headers and the column of headers meet: it heads nothing, so it needs no scope */
const isEmptyCorner = ($: CheerioAPI, th: Element): boolean =>
  $(th).prevAll('td, th').length === 0 && visibleText($(th).text()) === '' && $(th).find('img, svg').length === 0;

/** Whether a cell takes more than one row or column; `colspan="1"` is what every cell has, and `rowspan="0"` runs to the end of its group */
const spans = (cell: Element): boolean => Number(cell.attribs['colspan'] ?? 1) > 1 || /^\s*(?:0|[2-9]|[1-9]\d+)\s*$/.test(cell.attribs['rowspan'] ?? '');

interface TableIssue {
  /** Table identifier */
  table: string;
  /** Issue description */
  issue: string;
  /** Number of rows in table */
  rows: number;
  /** Number of columns in table */
  cols: number;
}

/**
 * Rule: Table Headers
 *
 * Checks that data tables have proper header cells (<th>) with scope attributes.
 *
 * Requirements:
 * - Data tables should have <th> elements for headers
 * - <th> should have scope when a table has both row and column headers
 * - Tables with spans should have a scope on every header, or id/headers attributes
 * - Layout tables should use role="presentation"; one that holds other tables
 *   and has no header or caption is taken for one
 */
export const tableHeadersRule = defineRule({
  id: 'a11y-table-headers',
  name: 'Table Headers',
  description: 'Checks that data tables mark their header cells with <th>, and a scope when rows and columns both have them',
  category: 'a11y',
  weight: 6,
  run: (context: AuditContext) => {
    const { $ } = context;

    const issues: TableIssue[] = [];
    const tables: Array<{ hasHeaders: boolean; isLayout: boolean }> = [];

    $('table').each((index, el) => {
      const $table = $(el);

      // Get table dimensions
      const rows = own($, $table, 'tr').length;
      const cols = own($, $table, 'tr').first().children('td, th').length;

      // Skip very small tables or layout tables
      if (isLayoutTable($, $table)) {
        tables.push({ hasHeaders: true, isLayout: true });
        return;
      }

      // Skip 1-row or 1-col tables (likely not data tables)
      if (rows <= 1 || cols <= 1) {
        return;
      }

      const tableId = $table.attr('id') || `table-${index + 1}`;
      const $headers = own($, $table, 'th');

      // Check for any headers
      if ($headers.length === 0) {
        issues.push({
          table: tableId,
          issue: 'No header cells (<th>) found',
          rows,
          cols,
        });
        tables.push({ hasHeaders: false, isLayout: false });
        return;
      }

      tables.push({ hasHeaders: true, isLayout: false });

      // Check for scope attributes
      let headersWithoutScope = 0;

      $headers.each((_, th) => {
        const $th = $(th);
        if (!SCOPES.has($th.attr('scope')?.toLowerCase() ?? '') && !isEmptyCorner($, th)) {
          headersWithoutScope++;
        }
      });

      // Headers in the first row alone, or the first column alone, need no scope
      // (W3C H63); with both, scope says which way each one reads
      const inFirstRow = own($, $table, 'tr').first().children('th').length;
      const both = inFirstRow > 1 && $headers.length > inFirstRow;
      if (headersWithoutScope > 0 && both && rows > 2) {
        issues.push({
          table: tableId,
          issue: `${counted(headersWithoutScope, 'header')} missing scope attribute`,
          rows,
          cols,
        });
      }

      // Check for complex tables needing id/headers. Headers in one row or one
      // column reach every cell beside a body cell that spans several
      const spanning = own($, $table, 'td, th').toArray().filter(spans);
      const inFirstColumn = own($, $table, 'tr').toArray().filter((row) => $(row).children('td, th').first().is('th')).length;
      const oneLine = $headers.length === inFirstRow || $headers.length === inFirstColumn;
      const isComplex = spanning.length > 0 && !(oneLine && spanning.every((cell) => cell.name === 'td'));

      if (isComplex && !own($, $table, '[headers]').length) {
        const enough = scopeIsEnough($, $table);
        if (enough !== true) {
          issues.push({
            table: tableId,
            issue:
              enough === 'no scope'
                ? 'Complex table (colspan/rowspan) needs a scope on every header, or id/headers attributes'
                : 'Column headers start again below the data, where the first ones still reach: tie the cells to them with id/headers attributes, or split the table',
            rows,
            cols,
          });
        }
      }
    });

    const dataTables = tables.filter((t) => !t.isLayout);
    const tablesWithHeaders = dataTables.filter((t) => t.hasHeaders).length;

    if (dataTables.length === 0) {
      return pass('a11y-table-headers', 'No data tables found on page', {
        layoutTables: tables.filter((t) => t.isLayout).length,
      });
    }

    if (issues.length === 0) {
      return pass('a11y-table-headers', 'All data tables have proper headers', {
        dataTables: dataTables.length,
        tablesWithHeaders,
      });
    }

    const noHeaderIssues = issues.filter((i) => i.issue.includes('No header'));

    if (noHeaderIssues.length > 0) {
      return fail(
        'a11y-table-headers',
        `${counted(noHeaderIssues.length, 'table')} missing header cells`,
        {
          issues: issues.slice(0, 10),
          dataTables: dataTables.length,
        }
      );
    }

    return warn(
      'a11y-table-headers',
      `Found ${counted(issues.length, 'table accessibility issue')}`,
      {
        issues,
        dataTables: dataTables.length,
        tablesWithHeaders,
      }
    );
  },
});
