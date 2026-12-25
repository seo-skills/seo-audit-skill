import { afterEach, describe, expect, it } from 'vitest';
import '../../rules/loader.js';
import { saveAuditToDatabase } from '../save-audit.js';
import { getAuditDetail, getRulePages, listAudits } from '../../dashboard/queries.js';
import type { PageRecord } from '../../site/page-record.js';
import { makeAuditResult, tempDatabase, type PageOutcome } from './test-fixtures.js';

const SITE = 'https://pages.test/';
const cleanups: Array<() => void> = [];
afterEach(() => cleanups.splice(0).forEach((cleanup) => cleanup()));

function open() {
  const t = tempDatabase();
  cleanups.push(t.cleanup);
  return t.db;
}

function record(position: number, path: string, facts: Partial<PageRecord> = {}): PageRecord {
  return {
    position, url: `${SITE}${path}`, finalUrl: null, state: 'audited', statusCode: 200, firstStatus: 200, redirects: 0, error: null,
    contentType: 'text/html; charset=utf-8', depth: 1, indexability: 'indexable', indexabilityReason: null, nofollow: false,
    title: `Title ${path}`, description: 'd', h1: 'h', canonical: `${SITE}${path}`, lang: 'en', pageKind: 'article', wordCount: 100 + position,
    responseMs: 10, sizeBytes: 1000, images: 1, inlinks: 2, outlinks: 3, externalLinks: 0, contentHash: 'c', mainHash: `m${path}`, ...facts,
  };
}

const outcome = (path: string, status: PageOutcome['status']): PageOutcome => ({ pageUrl: `${SITE}${path}`, status, ...(status === 'not-measured' && { weight: 0 }) });

function save(db: ReturnType<typeof open>, pages: PageRecord[], rules: Record<string, PageOutcome[]>) {
  return saveAuditToDatabase(makeAuditResult(SITE, { core: rules }), { db, pages });
}

describe('listing pages', () => {
  function site() {
    const db = open();
    const { id, auditId } = save(
      db,
      [
        record(0, '', { depth: 0 }),
        record(1, 'a_b', { wordCount: 5 }),
        record(2, 'aXb', { indexability: 'noindex', indexabilityReason: 'noindex in a robots meta tag or X-Robots-Tag' }),
        record(3, 'gone', { statusCode: 404, indexability: 'error', title: null }),
        record(4, 'dead', { state: 'error', statusCode: 0, depth: null, wordCount: null, error: 'reset' }),
        record(5, 'away', { state: 'off-host' }),
      ],
      {
        'core-title-present': [outcome('', 'pass'), outcome('a_b', 'pass'), outcome('aXb', 'warn'), outcome('gone', 'fail')],
        'core-h1-present': [outcome('', 'pass'), outcome('a_b', 'fail'), outcome('aXb', 'not-measured'), outcome('gone', 'fail')],
      }
    );
    const urls = (options: Parameters<typeof db.listPages>[1]) => db.listPages(id, options).pages.map((p) => p.url.slice(SITE.length));
    return { db, id, auditId, urls };
  }

  it('filters on facts and findings, and counts what matches', () => {
    const { db, id, urls } = site();
    expect(urls({})).toEqual(['', 'a_b', 'aXb', 'gone', 'dead', 'away']);
    expect(urls({ status: 404 })).toEqual(['gone']);
    expect(urls({ status: '2xx', state: 'audited' })).toEqual(['', 'a_b', 'aXb']);
    expect(urls({ indexability: 'noindex' })).toEqual(['aXb']);
    // A `_` in the text is itself, not "any character"
    expect(urls({ search: 'A_B' })).toEqual(['a_b']);
    expect(urls({ maxDepth: 0 })).toEqual(['']);
    expect(urls({ maxWords: 50 })).toEqual(['a_b']);
    expect(urls({ hasIssues: true })).toEqual(['a_b', 'aXb', 'gone']);
    expect(urls({ ruleId: 'core-title-present' })).toEqual(['aXb', 'gone']);
    expect(db.listPages(id, { limit: 2, offset: 1 })).toMatchObject({ total: 6, pages: [{ position: 1 }, { position: 2 }] });
  });

  it('sorts by any field, pages without a value last', () => {
    const { db, id, urls } = site();
    expect(urls({ sort: 'wordCount' })[0]).toBe('a_b');
    expect(urls({ sort: 'wordCount' }).at(-1)).toBe('dead');
    expect(urls({ sort: 'wordCount', descending: true }).at(-1)).toBe('dead');
    expect(() => db.listPages(id, { sort: 'x; DROP TABLE audits' as never })).toThrow(/Cannot sort/);
  });

  it('gives one page with its findings, fails first', () => {
    const { db, id } = site();
    const page = db.getPageByUrl(id, `${SITE}aXb`)!;
    expect(page).toMatchObject({ state: 'audited', warnCount: 1, failCount: 0, notMeasuredCount: 1, nofollow: false, mainHash: 'maXb' });
    expect(db.getPage(page.id)).toEqual(page);
    expect(db.getPageFindings(page.id).map((f) => [f.ruleId, f.status, f.weight])).toEqual([
      ['core-title-present', 'warn', 1],
      ['core-h1-present', 'not-measured', 0],
    ]);
    expect(db.getPageByUrl(id, 'https://pages.test/none')).toBeNull();
  });

  it('works out which pages a rule passed on', () => {
    const { db, auditId } = site();
    const answer = getRulePages(db, auditId, 'core-title-present')!;
    expect(answer.total).toBe(4);
    expect(answer.pages.map((p) => [p.pageUrl.slice(SITE.length), p.status, p.message])).toEqual([
      ['', 'pass', `core-title-present pass on ${SITE}`],
      ['a_b', 'pass', 'Passed'],
      ['aXb', 'warn', `core-title-present warn on ${SITE}aXb`],
      ['gone', 'fail', `core-title-present fail on ${SITE}gone`],
    ]);
    expect(getRulePages(db, auditId, 'core-title-present', { limit: 1, offset: 2 })).toMatchObject({ total: 4, pages: [{ status: 'warn' }] });
    // A page never fetched has no results: the report's page list leaves it out
    expect(getAuditDetail(db, auditId)!.result.coverage!.pages).toHaveLength(4);
  });
});

describe('what changed between two audits', () => {
  it('counts, per rule, pages that got the issue, lost it, or came and went', () => {
    const db = open();
    const paths = ['', 'a', 'b', 'c', 'old'];
    const first = save(db, paths.map((p, i) => record(i, p)), {
      'core-title-present': [outcome('', 'pass'), outcome('a', 'fail'), outcome('b', 'warn'), outcome('c', 'fail'), outcome('old', 'fail')],
      'core-h1-present': paths.map((p) => outcome(p, 'pass')),
    });
    const second = save(db, ['', 'a', 'b', 'c', 'new'].map((p, i) => record(i, p, p === 'a' ? { title: 'Changed', mainHash: 'x' } : {})), {
      'core-title-present': [outcome('', 'fail'), outcome('a', 'pass'), outcome('b', 'fail'), outcome('c', 'not-measured'), outcome('new', 'fail')],
      'core-h1-present': ['', 'a', 'b', 'c', 'new'].map((p) => outcome(p, 'pass')),
    });
    expect(db.getRulePageChanges(second.id, first.id)).toEqual([
      {
        ruleId: 'core-title-present', affected: 3, previouslyAffected: 4,
        appeared: 1, fixed: 1, stayed: 1, onNewPages: 1, onGonePages: 1, unclear: 1,
      },
    ]);
    expect(db.getPageFactChanges(second.id, first.id, { facts: ['title', 'mainHash', 'statusCode'] })).toEqual([
      {
        url: `${SITE}a`,
        pageId: db.getPageByUrl(second.id, `${SITE}a`)!.id,
        previousPageId: db.getPageByUrl(first.id, `${SITE}a`)!.id,
        changes: [
          { fact: 'title', before: 'Title a', after: 'Changed' },
          { fact: 'mainHash', before: 'ma', after: 'x' },
        ],
      },
    ]);
  });

  it('deletes an audit with its pages, counts and findings', () => {
    const db = open();
    const { auditId } = save(db, [record(0, '')], { 'core-title-present': [outcome('', 'fail')] });
    expect(listAudits(db)).toHaveLength(1);
    db.deleteAudit(auditId);
    for (const table of ['audit_pages', 'audit_rules', 'audit_findings']) {
      expect(db.getDb().prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get(), table).toBe(0);
    }
  });
});
