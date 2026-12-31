/** The HTML report says which audit it is of, which version ran it and how much of the site it read */
import { expect, it } from 'vitest';
import '../../rules/loader.js';
import { getAuditDetail } from '../../dashboard/queries.js';
import { getAuditsDatabase } from '../../storage/index.js';
import { saveLinkedAudit } from '../../storage/audits-db/test-fixtures.js';
import type { StoredAuditResult } from '../../types.js';
import { getVersion } from '../../version.js';
import { renderHtmlReport } from '../html-reporter.js';

const line = (html: string) => /<p class="score-coverage" id="source">([^<]*)<\/p>/.exec(html)?.[1];

function stored(set = ''): StoredAuditResult & { origin: NonNullable<StoredAuditResult['origin']> } {
  const db = getAuditsDatabase();
  const id = saveLinkedAudit(db, 'https://shop.test/');
  if (set) db.getDb().prepare(`UPDATE audits SET ${set} WHERE audit_id = ?`).run(id);
  return getAuditDetail(db, id)!.result as never;
}

it('names the audit, the version and the scope, and the commands that read the rest', () => {
  const result = stored(`pages_audited = 1200, run_json = '{"crawl":true}'`);
  const { auditId, commands } = result.origin;
  const html = renderHtmlReport(result);
  expect(line(html)).toBe(`Audit ${auditId} · SEOmator ${getVersion()} · crawl of 1,200 pages`);
  expect(html).toContain('<details class="closed-row" id="read-more"');
  expect(html).toContain('href="#read-more"');
  for (const command of Object.values(commands!)) expect(html).toContain(`<code>${command}</code>`);
});

it('says that one page is not the site, and that a crawl of one page is a crawl', () => {
  expect(line(renderHtmlReport(stored(`pages_audited = 1, run_json = '{"crawl":false}'`)))).toMatch(/ · audit of one page, not of the site$/);
  expect(line(renderHtmlReport(stored(`pages_audited = 1, run_json = '{"crawl":true}'`)))).toMatch(/ · crawl of 1 page$/);
});

it('says it of an interrupted crawl', () => {
  expect(line(renderHtmlReport(stored(`status = 'interrupted', pages_audited = 2, run_json = '{"crawl":true}'`)))).toMatch(/ · interrupted crawl of 2 pages$/);
});

it('names no audit and no command for a result that is not stored', () => {
  const { origin: _, ...result } = stored('pages_audited = 3');
  const html = renderHtmlReport({ ...result, origin: { engineVersion: '9.1.0' } });
  expect(line(html)).toBe('SEOmator 9.1.0 · crawl of 3 pages');
  expect(html).not.toContain('id="read-more"');
});
