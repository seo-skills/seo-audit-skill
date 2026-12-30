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
import { compareStored } from './comparison.js';
import { getAuditDetail, listAudits } from './queries.js';
import { getRuleHistory, listAuditFolders, listDuplicateGroups } from './site-views.js';
import { getPagesOverview, listAuditPages } from './pages.js';
import { listBrokenLinks } from './links.js';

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
    expect(text).toContain('score none (no pages were audited)');
    expect(text).not.toMatch(/score 0|did not keep it|did not run this check|No category scores changed/);
    const json = async (options: object) => JSON.parse(await printed(() => runCompare(undefined, { allowPartial: true, json: true, ...options } as never)));
    expect(await json({ to: empty, against: whole })).toMatchObject({ current: { score: null }, previous: { score: db.getAudit(whole)!.overallScore }, scoreDelta: null, categoryDeltas: [] });
    expect(await json({ to: whole, against: empty })).toMatchObject({ previous: { score: null }, scoreDelta: null, categoryDeltas: [] });
    expect(getRuleHistory(db, whole)!.audits.filter((audit) => audit.pages === 0).every((audit) => audit.score === null)).toBe(true);
  });

  it('has nothing to list because no page was audited, whatever is asked of it', async () => {
    const how = 'This audit was interrupted before any page was audited';
    expect(listAuditPages(db, empty)).toMatchObject({ stored: false, notice: `${how}, so there are no pages to list.` });
    expect(getPagesOverview(db, empty)!.notice).toBe(`${how}, so there are no pages to list.`);
    expect(listAuditFolders(db, empty)!.notice).toBe(`${how}, so there are no folders to list.`);
    expect(listBrokenLinks(db, empty)!.notice).toBe(`${how}, so there are no links to list.`);
    const { stored, notice, kinds } = listDuplicateGroups(db, empty)!;
    expect({ stored, notice }).toEqual({ stored: false, notice: `${how}.` });
    expect(new Set(kinds.map((kind) => kind.unavailable))).toEqual(new Set(['No page was audited, so there is nothing to compare.']));

    const later = compareStored(db, empty, whole)!;
    expect(later.notices.map(({ code, material }) => [code, material])).toEqual([['partial', true], ['no-page-data', false]]);
    expect(later.notices[0]!.message).toContain('was interrupted before any page was audited, so there is nothing to compare with.');
    expect(later.notices[1]!.message).toBe('The later audit has no page data: no page was audited.');
    expect(new Set(later.rules.removed.map((rule) => rule.whyNotMeasured))).toEqual(new Set(['No page was audited in the later audit']));
    expect(compareStored(db, whole, empty)!.notices.find(({ code }) => code === 'no-page-data')!.message).toBe('The earlier audit has no page data: no page was audited.');
  });

  it('beside another one is said to have nothing, on both sides', async () => {
    const other = AuditWriter.begin(db.getAudit(whole)!.startUrl, { db }).interrupt(true)!;
    const said = compareStored(db, other, empty)!.notices.map(({ message }) => message);
    expect(said).toEqual([
      `The earlier audit (${empty}) was interrupted before any page was audited.`,
      `The later audit (${other}) was interrupted before any page was audited.`,
      'Neither audit has any page data: no page was audited in either.',
    ]);
    const { runCompare } = await import('../commands/compare.js');
    const text = await printed(() => runCompare(undefined, { from: empty, to: other, allowPartial: true } as never));
    expect(text.replace(/\s+/g, ' ')).toContain('Neither audit has any page data: no page was audited in either.');
    expect(text).toContain('not comparable: no pages were audited in either');
    expect(text).not.toMatch(/Neither audit has no|looks new|not crawled this time/);
    db.deleteAudit(other);
  });

  it('is not what a crawl still running is, whose pages are counted as they come', () => {
    const writer = AuditWriter.begin('https://running.test/', { db });
    const id = writer.auditId;
    expect(listAuditPages(db, id)!.notice).toContain('has only just started');
    expect(listDuplicateGroups(db, id)!.notice).toContain('is still running');
    writer.interrupt(true);

    // Its row says 0 pages until it ends; the two it has stored are compared
    const running = saveLinkedAudit(db, 'https://two.test/');
    db.getDb().prepare("UPDATE audits SET status = 'running', pages_audited = 0 WHERE audit_id = ?").run(running);
    expect(listDuplicateGroups(db, running)!.kinds.find(({ kind }) => kind === 'title')!.unavailable).toBeNull();
    db.deleteAudit(running);
  });
});
