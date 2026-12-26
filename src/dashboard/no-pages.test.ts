/**
 * An audit of no page: a crawl cut short before its first one. It is stored so
 * `--resume` can go on with it, and used to be read back as score 0, grade F.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import '../rules/loader.js';
import { AuditWriter } from '../storage/audit-writer.js';
import type { AuditsDatabase } from '../storage/audits-db/index.js';
import { saveLinkedAudit, tempDatabase } from '../storage/audits-db/test-fixtures.js';
import { renderHtmlReport, renderLlmReport, renderMarkdownReport } from '../reporters/index.js';
import { hasScore } from '../types.js';
import { compareStored, getAuditDetail, listAudits } from './queries.js';
import { getRuleHistory } from './site-views.js';

const stored = vi.hoisted(() => ({ db: null as unknown }));
vi.mock('../storage/index.js', async (original) => ({
  ...(await original<typeof import('../storage/index.js')>()),
  getAuditsDatabase: () => stored.db,
  closeAuditsDatabase: () => {},
}));

let db: AuditsDatabase;
let cleanup: () => void;
let empty: string;
let whole: string;

beforeAll(() => {
  ({ db, cleanup } = tempDatabase());
  stored.db = db;
  whole = saveLinkedAudit(db, 'https://example.com/');
  const writer = AuditWriter.begin(db.getAudit(whole)!.startUrl, { db });
  empty = writer.interrupt(true)!;
});
afterAll(() => cleanup());

async function printed(run: () => Promise<void>): Promise<string> {
  const lines: string[] = [];
  const spies = (['log', 'error'] as const).map((name) => vi.spyOn(console, name).mockImplementation((...args) => void lines.push(args.join(' '))));
  try {
    await run();
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
  return lines.join('\n').replace(/\u001b\[[0-9;]*m/g, '');
}

describe('an audit of no page', () => {
  it('has no score, and says why, in the list and in the detail', () => {
    expect(listAudits(db, { status: 'all' }).find(({ auditId }) => auditId === empty)).toMatchObject({ overallScore: null, noPages: true, pagesAudited: 0, status: 'interrupted' });
    const detail = getAuditDetail(db, empty)!;
    expect(detail.audit).toMatchObject({ overallScore: null, noPages: true });
    expect(detail.result).toMatchObject({ overallScore: null, noPages: true, crawledPages: 0, categoryResults: [] });
    expect(detail.result.warnings).toEqual(['This audit was interrupted before any page was audited, so it has no score.']);
    expect(hasScore(detail.result)).toBe(false);
  });

  it('leaves an audit of pages as it was', () => {
    const { audit, result } = getAuditDetail(db, whole)!;
    expect(audit.overallScore).toBe(db.getAudit(whole)!.overallScore);
    expect(audit).not.toHaveProperty('noPages');
    expect(result).not.toHaveProperty('noPages');
    expect(hasScore(result)).toBe(true);
  });

  it('is reported in every format without a score or a grade', async () => {
    const { runReport } = await import('../commands/report.js');
    const { result } = getAuditDetail(db, empty)!;
    const reports = {
      terminal: await printed(() => runReport(empty, { list: false, format: 'table' })),
      markdown: renderMarkdownReport(result),
      html: renderHtmlReport(result).replace(/<style>[\s\S]*?<\/style>/, ''),
      llm: renderLlmReport(result),
    };
    for (const [format, text] of Object.entries(reports)) {
      expect(text, format).toMatch(/No pages were audited/);
      expect(text, format).not.toMatch(/\/100|\([A-F]\)|grade="|score="|Poor|Top grade|Audit failed/i);
    }
    const json = JSON.parse(await printed(() => runReport(empty, { list: false, format: 'json' })));
    expect(json.result).toMatchObject({ overallScore: null, noPages: true });
  });

  it('takes no part in a score change', async () => {
    expect(compareStored(db, empty, whole)).toMatchObject({ scoreDelta: null, comparable: false });
    const { runCompare } = await import('../commands/compare.js');
    const text = await printed(() => runCompare(undefined, { to: empty, against: whole, allowPartial: true } as never));
    expect(text).toContain('not comparable: no pages were audited in one of the two');
    expect(getRuleHistory(db, whole)!.audits.filter((audit) => audit.pages === 0).every((audit) => audit.score === null)).toBe(true);
  });
});
