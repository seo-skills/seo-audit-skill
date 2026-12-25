/**
 * The JSON report as lines: one small JSON document each, so a report of any
 * size is written, read and filtered without holding all of it.
 *
 *   {"record":"audit","ndjsonVersion":1, ...}   the result without what follows
 *   {"record":"category","categoryId":…}        one per category, with its rule tallies
 *   {"record":"extra","name":…,"value":…}       one per section of `extras`
 *   {"record":"page","url":…,"metrics":…}       one per page: its measured numbers
 *   {"record":"result","categoryId":…,"ruleId":…}  one per finding on a page
 *   {"record":"end","results":N,"pages":N}      last; without it the report was cut short
 *
 * A result line is the JSON report's own result with its category beside it.
 * Readers ignore records and fields they do not know; `ndjsonVersion` goes up
 * only when one they do know changes its meaning.
 */
import type { AuditResult, CategoryResult, PageMetrics, RuleResult } from '../types.js';
import { stringifyValue } from './json.js';

export const NDJSON_VERSION = 1;

/** Text is handed to the writer in pieces of about this many characters */
const CHUNK_CHARS = 1 << 20;

/** Write `result` as lines to `write`, many to a piece */
export function streamNdjson(result: AuditResult, write: (chunk: string) => void): void {
  let pending: string[] = [];
  let chars = 0;
  const line = (record: string, value: object): void => {
    const text = stringifyValue({ record, ...value });
    pending.push(text, '\n');
    chars += text.length + 1;
    if (chars < CHUNK_CHARS) return;
    write(pending.join(''));
    pending = [];
    chars = 0;
  };

  const { categoryResults, pageMetrics, extras, ...rest } = result;
  line('audit', { ndjsonVersion: NDJSON_VERSION, ...rest });
  for (const { results: _results, ...category } of categoryResults) line('category', category);
  for (const [name, value] of Object.entries(extras ?? {})) if (value !== undefined) line('extra', { name, value });
  for (const page of pageMetrics ?? []) line('page', page);
  let results = 0;
  for (const { categoryId, results: found } of categoryResults) {
    for (const one of found) {
      line('result', { categoryId, ...one });
      results++;
    }
  }
  line('end', { results, pages: pageMetrics?.length ?? 0 });
  write(pending.join(''));
}

/**
 * The result a report's lines hold.
 *
 * @throws Error when the first line is not an audit record, a line is not
 *   JSON, or the report has no end record
 */
export function readNdjson(lines: Iterable<string>): AuditResult {
  let result: AuditResult | undefined;
  const categories = new Map<string, CategoryResult>();
  let ended = false;
  let number = 0;
  for (const text of lines) {
    number++;
    let parsed: { record?: string } & Record<string, unknown>;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error(`Line ${number} of the report is not JSON: the file is damaged or was cut short`);
    }
    const { record, ...value } = parsed;
    if (!result) {
      if (record !== 'audit') throw new Error('Not an NDJSON report: its first line is no audit record');
      const { ndjsonVersion, ...header } = value;
      if (ndjsonVersion !== NDJSON_VERSION) throw new Error(`The report is NDJSON version ${String(ndjsonVersion)}; this seomator reads version ${NDJSON_VERSION}`);
      result = { ...header, categoryResults: [] } as unknown as AuditResult;
    } else if (record === 'category') {
      const category = { ...value, results: [] } as unknown as CategoryResult;
      categories.set(category.categoryId, category);
      result.categoryResults.push(category);
    } else if (record === 'extra') {
      result.extras = { ...result.extras, [String(value['name'])]: value['value'] };
    } else if (record === 'page') {
      (result.pageMetrics ??= []).push(value as unknown as PageMetrics);
    } else if (record === 'result') {
      const { categoryId, ...one } = value;
      categories.get(String(categoryId))?.results.push(one as unknown as RuleResult);
    } else if (record === 'end') {
      ended = true;
    }
  }
  if (!result || !ended) throw new Error('The report has no end record: it was not written to its end, or the file was cut short');
  return result;
}
