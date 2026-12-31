/**
 * A stored audit as a JSON file: the summary the pages are drawn from, or the
 * same document with every finding under it.
 */
import type { AuditsDatabase } from '../storage/audits-db/index.js';
import { streamJson, stringifyValue } from '../reporters/json.js';
import { withFixFirst } from '../reporters/fix-first.js';
import type { AuditDetail } from './contract.js';

/** Text is handed over in pieces of about this many characters */
const CHUNK_CHARS = 1 << 20;

/** The summary, with a first line that says it is one and how to get the rest */
export function summaryDocument(detail: AuditDetail): { contents: string } & AuditDetail {
  return {
    contents:
      'Summary: one entry per check, with how many pages it affects and a few of them. ' +
      `For every finding on every page, export "JSON, every finding" or run: ${detail.result.origin?.commands?.findings ?? `seomator report ${detail.audit.auditId} --format json --all-findings`}`,
    ...detail,
    result: withFixFirst(detail.result),
  };
}

/**
 * The summary document, then `findings`: one line per check and page that did
 * not pass, as `--format ndjson` writes a result. Passes are counted in each
 * check's `totalPages` and `affectedPages`. A crawl's findings can run to
 * hundreds of megabytes, so they are read a check at a time.
 */
export function* fullJson(db: AuditsDatabase, detail: AuditDetail): Generator<string> {
  const stored = db.getAudit(detail.audit.auditId);
  if (!stored) return;
  const head: string[] = [];
  streamJson(
    {
      contents: 'Complete: `result` has one entry per check, `findings` every check and page that did not pass. Passes are counted, not listed.',
      ...detail,
      result: withFixFirst(detail.result),
    },
    (chunk) => head.push(chunk)
  );
  // The document stays open for one more field
  head.push(head.pop()!.replace(/\n\}$/, ''));
  yield* head;

  let pending = ',\n  "findings": [';
  let first = true;
  for (const category of detail.result.categoryResults) {
    for (const { ruleId } of category.results) {
      for (const row of db.getResultsByRule(stored.id, ruleId)) {
        // Audits stored before schema 10 hold their passes as rows
        if (row.status === 'pass') continue;
        pending +=
          (first ? '\n    ' : ',\n    ') +
          stringifyValue({
            categoryId: row.categoryId,
            ruleId,
            status: row.weight === 0 ? 'not-measured' : row.status,
            score: row.score,
            message: row.message,
            pageUrl: row.pageUrl,
            details: row.details ?? undefined,
          });
        first = false;
        if (pending.length < CHUNK_CHARS) continue;
        yield pending;
        pending = '';
      }
    }
  }
  yield `${pending}${first ? '' : '\n  '}]\n}\n`;
}
