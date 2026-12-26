import { afterEach, describe, expect, it } from 'vitest';
import '../../rules/loader.js';
import { saveAuditToDatabase } from '../save-audit.js';
import { getAuditDetail, getRulePages, listAudits } from '../../dashboard/queries.js';
import { MAX_ROBOTS_STORED, MAX_SITEMAP_URLS_STORED, writeSiteFiles, type SiteFiles } from './site-files.js';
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
    position, url: `${SITE}${path}`, finalUrl: null, state: 'audited', statusCode: 200, firstStatus: 200, redirects: 0, redirectTarget: null, error: null,
    contentType: 'text/html; charset=utf-8', depth: 1, indexability: 'indexable', indexabilityReason: null, nofollow: false,
    title: `Title ${path}`, description: 'd', h1: 'h', canonical: `${SITE}${path}`, lang: 'en', pageKind: 'article', wordCount: 100 + position,
    responseMs: 10, sizeBytes: 1000, images: 1, inlinks: 2, outlinks: 3, externalLinks: 0, inSitemap: true, contentHash: 'c', mainHash: `m${path}`,
    render: 'off', lcpMs: null, cls: null, inpMs: null, fcpMs: null, ttfbMs: null, tbtMs: null, domNodes: 900, metrics: {}, ...facts,
  };
}

const outcome = (path: string, status: PageOutcome['status']): PageOutcome => ({ pageUrl: `${SITE}${path}`, status, ...(status === 'not-measured' && { weight: 0 }) });

function save(db: ReturnType<typeof open>, pages: PageRecord[], rules: Record<string, PageOutcome[]>) {
  return saveAuditToDatabase(makeAuditResult(SITE, { core: rules }), { db, pages });
}

function siteFiles(robots: Partial<SiteFiles['robots']> = {}, sitemap: Partial<SiteFiles['sitemap']> = {}): SiteFiles {
  return {
    robots: { url: `${SITE}robots.txt`, origin: SITE, outcome: 'ok', status: 200, content: 'User-agent: *\nDisallow: /x\n', ...robots },
    sitemap: { urls: [], entries: [], sources: [], documents: [], isIndex: false, skippedSitemaps: 0, complete: true, gaps: [], ...sitemap },
  };
}

describe("an audit's robots.txt and sitemap", () => {
  const store = (files?: SiteFiles) => {
    const db = open();
    const { id } = saveAuditToDatabase(makeAuditResult(SITE, { core: {} }), { db, site: files });
    return db.getSiteFiles(id);
  };

  it('are kept whole, crawled URLs or not', () => {
    const urls = Array.from({ length: 13_000 }, (_, i) => `${SITE}products/${i}`);
    const kept = store(siteFiles({}, { urls, sources: [`${SITE}sitemap.xml`] }))!;
    expect(kept.robots).toMatchObject({ outcome: 'ok', status: 200, content: 'User-agent: *\nDisallow: /x\n', truncated: false });
    expect(kept.robots.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(kept.sitemap).toEqual({ urls, total: 13_000, truncated: false, complete: true, gaps: [], sources: [`${SITE}sitemap.xml`] });
  });

  it('tells none, unreadable and not stored apart', () => {
    expect(store()).toBeNull();
    expect(store(siteFiles({ outcome: 'absent', status: 404, content: undefined }))).toMatchObject({
      robots: { outcome: 'absent', status: 404, content: null, hash: null }, sitemap: { urls: [], total: 0, complete: true },
    });
    expect(store(siteFiles({ outcome: 'error', status: null, content: undefined, problem: 'timed out' }))!.robots).toMatchObject({
      outcome: 'error', status: null, problem: 'timed out', content: null,
    });
    // An empty file is a file
    expect(store(siteFiles({ content: '' }))!.robots).toMatchObject({ outcome: 'ok', content: '' });
  });

  it('are cut at a limit, which is said, and hold no credentials', () => {
    const long = `# ${'x'.repeat(MAX_ROBOTS_STORED)}`;
    const urls = Array.from({ length: MAX_SITEMAP_URLS_STORED + 1 }, (_, i) => `https://user:pw@pages.test/${i}`);
    const kept = store(siteFiles({ content: long }, { urls }))!;
    expect(kept.robots).toMatchObject({ truncated: true });
    expect(kept.robots.content).toHaveLength(MAX_ROBOTS_STORED);
    expect(kept.sitemap).toMatchObject({ truncated: true, total: MAX_SITEMAP_URLS_STORED + 1 });
    expect(kept.sitemap.urls).toHaveLength(MAX_SITEMAP_URLS_STORED);
    expect(kept.sitemap.urls[0]).toBe('https://pages.test/0');
    expect(store(siteFiles({}, { urls: [SITE], gaps: [{ kind: 'truncated', limit: 50_000 }], complete: false }))!.sitemap).toMatchObject({ truncated: true, complete: false });
  });
});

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
      ['a_b', 'pass', `core-title-present pass on ${SITE}a_b`],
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

  it('does not call an issue fixed because its page stopped being one', () => {
    const db = open();
    const paths = ['fixed', 'now404', 'nowloops', 'nowdead', 'notasked', 'was404'];
    const first = save(db, paths.map((p, i) => record(i, p, p === 'was404' ? { statusCode: 404 } : {})), {
      'core-title-present': paths.map((p) => outcome(p, 'fail')),
    });
    const second = save(
      db,
      [
        record(0, 'fixed'),
        record(1, 'now404', { statusCode: 404 }),
        record(2, 'nowloops', { state: 'redirect-loop', statusCode: 301 }),
        record(3, 'nowdead', { state: 'error', statusCode: 0 }),
        record(4, 'was404'),
      ],
      // The site's 404 page has a title, so the rule passes there
      { 'core-title-present': ['fixed', 'now404', 'was404'].map((p) => outcome(p, 'pass')) }
    );
    expect(db.getRulePageChanges(second.id, first.id)).toMatchObject([{ affected: 0, previouslyAffected: 6, fixed: 1, onGonePages: 4, unclear: 1 }]);
    // A 404 that is a page now never had a title of its own to fix
    expect(db.crawlDiff(second.id, first.id).issues()).toMatchObject([{ resolved: 1, onErrorPages: 1 }]);
    expect(db.getPageByUrl(second.id, `${SITE}notasked`)).toBeNull();
    expect(db.getPageByUrl(second.id, `${SITE}nowdead`)).toMatchObject({ state: 'error', statusCode: null });
  });

  it('gives the measured numbers that differ, and only those both audits measured', () => {
    const db = open();
    const before = save(db, [
      record(0, '', { render: 'done', lcpMs: 1200.5, cls: 0, metrics: { title_length: 30, text_html_percent: 12.5 } }),
      record(1, 'a', { render: 'done', lcpMs: 900, metrics: { title_length: 40 } }),
      record(2, 'gone', { metrics: { title_length: 5 } }),
    ], {});
    const after = save(db, [
      record(0, '', { render: 'done', lcpMs: 2400, cls: 0, metrics: { title_length: 30, text_html_percent: 10 } }),
      record(1, 'a', { render: 'time-limit', domNodes: 950, metrics: { title_length: 44, h1_count: 1 } }),
      record(3, 'new', { metrics: { title_length: 6 } }),
    ], {});
    const short = (changes: ReturnType<typeof db.getPageMetricChanges>) => changes.map((c) => [c.url.slice(SITE.length), c.metric, c.before, c.after]);
    expect(short(db.getPageMetricChanges(after.id, before.id))).toEqual([
      ['', 'lcp_ms', 1200.5, 2400],
      ['', 'text_html_percent', 12.5, 10],
      ['a', 'dom_nodes', 900, 950],
      ['a', 'title_length', 40, 44],
    ]);
    expect(short(db.getPageMetricChanges(after.id, before.id, { metrics: ['title_length', 'cls'] }))).toEqual([['a', 'title_length', 40, 44]]);
    expect(db.getPageMetricChanges(after.id, before.id, { metrics: [] })).toEqual([]);

    const page = db.getPageByUrl(after.id, `${SITE}a`)!;
    expect(page).toMatchObject({ render: 'time-limit', lcpMs: null, cls: null, domNodes: 950 });
    expect(db.getPageMetrics(page.id)).toMatchObject({ dom_nodes: 950, title_length: 44, h1_count: 1, word_count: 101 });
    expect(db.getPageMetrics(page.id)).not.toHaveProperty('lcp_ms');

    db.deleteAudit(after.auditId);
    db.deleteAudit(before.auditId);
    expect(db.getDb().prepare('SELECT COUNT(*) FROM audit_page_metrics').pluck().get()).toBe(0);
  });

  it('deletes an audit with its pages, counts and findings', () => {
    const db = open();
    const { id, auditId } = save(db, [record(0, '')], { 'core-title-present': [outcome('', 'fail')] });
    writeSiteFiles(db.getDb(), id, siteFiles());
    expect(listAudits(db)).toHaveLength(1);
    db.deleteAudit(auditId);
    for (const table of ['audit_pages', 'audit_rules', 'audit_findings', 'audit_site']) {
      expect(db.getDb().prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get(), table).toBe(0);
    }
  });
});
