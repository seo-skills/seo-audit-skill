/**
 * CSV a spreadsheet opens as it is: UTF-8 with a byte order mark (Excel reads
 * Turkish letters wrong without it), CRLF between records, quotes where a cell
 * needs them, and no cell that a spreadsheet would run as a formula.
 */

export type CsvDelimiter = ',' | ';' | '\t';

/** Names a user writes for them. Excel wants semicolons where the decimal mark is a comma, as in Turkish. */
export const CSV_DELIMITERS = { comma: ',', semicolon: ';', tab: '\t' } as const satisfies Record<string, CsvDelimiter>;
export type CsvDelimiterName = keyof typeof CSV_DELIMITERS;

export const CSV_BOM = '\uFEFF';

/**
 * Text a spreadsheet takes for a formula: `=`, `+`, `-` or `@` first, also
 * after blanks and in their full-width forms, and a leading tab or return.
 */
const FORMULA = /^(?:[\t\r\n]|\s*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20])/;

function cell(value: string | number | boolean | null | undefined, delimiter: CsvDelimiter): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (typeof value === 'number') {
    const digits = String(Math.round(value * 1000) / 1000);
    // With semicolons the reader's decimal mark is a comma: "2.5" would be read as text or a date
    return delimiter === ';' ? digits.replace('.', ',') : digits;
  }
  // The apostrophe says "this is text"; what a site wrote in its title is never run
  const text = FORMULA.test(value) ? `'${value}` : value;
  return /["\r\n]/.test(text) || text.includes(delimiter) || /^\s|\s$/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** One record, with its line end */
export function csvRecord(values: ReadonlyArray<string | number | boolean | null | undefined>, delimiter: CsvDelimiter = ','): string {
  return `${values.map((value) => cell(value, delimiter)).join(delimiter)}\r\n`;
}
