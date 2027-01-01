// Regression: ISSUE-008 — a stored crawl forgot that it had gaps
// Found by /qa on 2026-11-18
// Report: .gstack/qa-reports/run-20261118T115906Z/qa-report-seomator-cli-2026-11-18.md
//
// A crawl that could not measure every page ends `completed-with-gaps`, with
// counts of the pages it lost ("Measured 2 of 3 pages · 1 rate-limited"). The
// live result had both, but saving dropped them, so every stored crawl read
// back as complete: the dashboard and the desktop app said "Completed", and
// `seomator report` and MCP get_audit printed no coverage line.
import { describe, it, expect, afterEach } from 'vitest';
import '../rules/loader.js';
import { tempDatabase } from './audits-db/test-fixtures.js';
import { saveAuditToDatabase } from './save-audit.js';
import { getAuditDetail } from '../dashboard/queries.js';
import { pageRecord } from '../site/page-record.js';
import { coverageLine } from '../reporters/coverage-line.js';
import { renderLlmReport } from '../reporters/llm-reporter.js';
import type { AuditCoverage, AuditResult, StoredAuditResult, CompletionState } from '../types.js';

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
});

const PAGES = ['https://site.test/', 'https://site.test/a'];

function crawl(completionState: CompletionState, counts: Omit<AuditCoverage, 'pages' | 'detail'>): AuditResult {
  return {
    url: PAGES[0],
    overallScore: 80,
    timestamp: '2026-11-18T00:00:00.000Z',
    crawledPages: PAGES.length,
    coverage: { pages: PAGES, detail: 'per-page', ...counts },
    completionState,
    categoryResults: [
      {
        categoryId: 'core',
        score: 50,
        passCount: 1,
        warnCount: 0,
        failCount: 1,
        results: PAGES.map((pageUrl, i) => ({
          ruleId: 'core-canonical-present',
          status: i === 0 ? ('pass' as const) : ('fail' as const),
          message: i === 0 ? 'Canonical present' : 'No canonical',
          score: i === 0 ? 100 : 0,
          weight: 10,
          details: { pageUrl },
        })),
      },
    ],
  };
}

function storedCopy(result: AuditResult): StoredAuditResult {
  const temp = tempDatabase();
  cleanups.push(temp.cleanup);
  const saved = saveAuditToDatabase(result, { db: temp.db });
  return getAuditDetail(temp.db, saved.auditId)!.result;
}

describe('a stored crawl', () => {
  it('keeps its gaps: completion state and the pages it could not measure', () => {
    const stored = storedCopy(crawl('completed-with-gaps', { attempted: 3, measured: 2, rateLimited: 1, failed: 0, notFetched: 0 }));
    expect(stored.completionState).toBe('completed-with-gaps');
    expect(coverageLine(stored)).toBe('Measured 2 of 3 pages · 1 rate-limited');
  });

  it('prints the coverage line in the report an agent reads back', () => {
    const stored = storedCopy(crawl('completed-with-gaps', { attempted: 3, measured: 2, rateLimited: 0, failed: 0, notFetched: 1 }));
    expect(renderLlmReport(stored)).toContain('Measured 2 of 3 pages · 1 not fetched');
  });

  it('that measured every page reads back as completed, with no coverage line', () => {
    const stored = storedCopy(crawl('completed', { attempted: 2, measured: 2, rateLimited: 0, failed: 0, notFetched: 0 }));
    expect(stored.completionState).toBe('completed');
    expect(coverageLine(stored)).toBeNull();
  });
});

describe('a stored crawl that reached its page limit', () => {
  it('says so, and what the limit was spent on, as the live one does', () => {
    const live = crawl('completed', {
      attempted: 5000, measured: 5000, rateLimited: 0, failed: 0, notFetched: 0,
      redirected: 250, errorResponses: 250, pageLimit: { limit: 5000, notCrawled: 512 },
    });
    const stored = storedCopy(live);
    expect(coverageLine(stored)).toBe(coverageLine(live));
    expect(coverageLine(stored)).toBe(
      'Of 5,000 URLs: 4,500 pages, 250 redirected to a page, 250 answered 4xx or 5xx · ' +
        'Page limit: stopped at 5,000 URLs (max_pages); 512 more found and not crawled'
    );
  });
});

describe('a stored crawl that read a page only through a redirect', () => {
  it('says that the redirect is judged as the page, as the live one does', () => {
    const live = crawl('completed', { attempted: 60, measured: 60, rateLimited: 0, failed: 0, notFetched: 0, redirected: 20, redirectsJudged: 13 });
    const stored = storedCopy(live);
    expect(coverageLine(stored)).toBe(coverageLine(live));
    expect(coverageLine(stored)).toBe('Of 60 URLs: 40 pages, 20 redirected to a page (13 of them judged as that page, which the crawl has under no other address)');
  });
});

describe('a stored crawl that met error pages', () => {
  it('names the first of them, as the live one does', () => {
    const errorPages = Array.from({ length: 60 }, (_, i) => `https://site.test/gone-${i}`);
    const live = crawl('completed', { attempted: 100, measured: 100, rateLimited: 0, failed: 0, notFetched: 0, errorResponses: 60, errorPages });
    const stored = storedCopy(live);
    expect(coverageLine(stored)).toBe(coverageLine(live));
    expect(coverageLine(stored)).toBe(
      'Of 100 URLs: 40 pages, 60 answered 4xx or 5xx (https://site.test/gone-0, https://site.test/gone-1, https://site.test/gone-2 and 57 more)'
    );
    expect(stored.coverage!.errorPagesSample).toEqual(errorPages.slice(0, 50));
  });
});

describe('a stored crawl of a site whose links all redirect', () => {
  it('keeps every coverage note, and its final URLs, past the size of one section', () => {
    const long = 'x'.repeat(200);
    const pages = Array.from({ length: 3000 }, (_, i) => `https://site.test/old-${i}-${long}`);
    const finalUrls = Object.fromEntries(pages.map((url, i) => [url, `https://site.test/new-${i}-${long}`]));
    const live = crawl('completed', {
      attempted: 3000, measured: 3000, rateLimited: 0, failed: 0, notFetched: 0,
      redirected: 3000, robotsBlocked: 4, robotsBlockedSample: [], pageLimit: { limit: 3000, notCrawled: 7 }, finalUrls,
    });
    live.coverage!.pages = pages;
    const temp = tempDatabase();
    cleanups.push(temp.cleanup);
    const records = pages.map((url, position) =>
      pageRecord(
        { url, context: { url, finalUrl: finalUrls[url], statusCode: 200, headers: {}, links: [], images: [], redirectChain: [] } as never },
        position,
        { info: { statusCode: 200, noindex: false, nofollow: false, disallowed: false, hreflangOut: {} } }
      )
    );
    const saved = saveAuditToDatabase(live, { db: temp.db, pages: records });
    const stored = getAuditDetail(temp.db, saved.auditId)!.result;
    expect(coverageLine(stored)).toBe(coverageLine(live));
    expect(stored.coverage!.finalUrls).toEqual(finalUrls);
  });
});

describe('a stored single-page audit', () => {
  it('has no completion state, as the live one has none', () => {
    const { completionState: _state, ...single } = crawl('completed', {});
    const stored = storedCopy({ ...single, crawledPages: 1, coverage: undefined });
    expect(stored.completionState).toBeUndefined();
    expect(coverageLine(stored)).toBeNull();
  });
});

describe('a stored crawl keeps its coverage notes', () => {
  it('reads back loops, robots.txt exclusions, a robots.txt problem, final URLs and the start-URL warning, without credentials', () => {
    const live = crawl('completed', {
      attempted: 3,
      measured: 2,
      rateLimited: 0,
      failed: 0,
      notFetched: 0,
      loops: 1,
      robotsBlocked: 2,
      robotsBlockedSample: ['https://user:pass@site.test/private?x=1', 'https://site.test/admin'],
      robotsTxtProblem: { url: 'https://site.test/robots.txt', problem: 'HTTP 503' },
      sitemapProblems: [{ url: 'https://help.site.test/sitemap.xml', problem: 'no answer' }, { url: 'https://site.test/b.xml', problem: 'HTTP 503' }],
      finalUrls: { 'https://site.test/': 'https://www.site.test/' },
    });
    live.extras = { crawl: { startUrlWarning: 'start URL redirected to https://b.test/; the crawl stays on https://site.test; audit https://b.test/ instead' } };
    const stored = storedCopy(live);
    expect(stored.coverage).toMatchObject({
      loops: 1,
      robotsBlocked: 2,
      robotsBlockedSample: ['https://site.test/private?x=1', 'https://site.test/admin'],
      robotsTxtProblem: { url: 'https://site.test/robots.txt', problem: 'HTTP 503' },
      finalUrls: { 'https://site.test/': 'https://www.site.test/' },
    });
    expect((stored.extras?.crawl as { startUrlWarning?: string } | undefined)?.startUrlWarning).toContain('start URL redirected');
    expect(coverageLine(stored)).toBe(
      'Measured 2 of 3 pages · Redirect loops: 1 · Robots.txt: 2 linked URLs not crawled · robots.txt returned 503: crawled as if absent; robots checks not measured' +
        ' · Sitemap: https://help.site.test/sitemap.xml did not answer, nor could 1 more sitemap be read; pages only listed there were not crawled'
    );
  });
});

describe('a stored crawl keeps what its limits and its scripts left unread', () => {
  it('reads the counts back, and an audit stored without them has none', () => {
    const counts = { attempted: 2, measured: 2, rateLimited: 0, failed: 0, notFetched: 0 };
    const unread = { sitemapsNotRead: 48_969, sitemapUrlLimit: 50_000, shellPages: 1 };
    const stored = storedCopy(crawl('completed', { ...counts, ...unread }));
    expect(stored.coverage).toMatchObject(unread);
    expect(coverageLine(stored)).toBe(
      'Sitemap limit: 48,969 sitemaps were not read and URLs past 50,000 were dropped, so pages only listed there may be missing' +
        ' · 1 of 2 pages is a shell that a script fills, so what it holds was not read: run again with --render'
    );
    const older = storedCopy(crawl('completed', counts));
    for (const field of Object.keys(unread)) expect(older.coverage).not.toHaveProperty(field);
  });
});

describe('a stored crawl keeps the pages whose render did not finish', () => {
  it('reads back how many, how many hit the time limit, and which, without credentials', () => {
    const stored = storedCopy(
      crawl('completed', {
        attempted: 2,
        measured: 2,
        rateLimited: 0,
        failed: 0,
        notFetched: 0,
        notRendered: 1,
        renderTimeLimited: 1,
        notRenderedSample: [{ url: 'https://user:pass@site.test/busy', problem: 'stopped' }],
      })
    );
    expect(stored.coverage).toMatchObject({
      notRendered: 1,
      renderTimeLimited: 1,
      notRenderedSample: [{ url: 'https://site.test/busy', problem: 'stopped' }],
    });
    expect(coverageLine(stored)).toBe('Render: 1 page not measured, stopped at the time limit (https://site.test/busy)');
  });
});

describe('a stored crawl keeps its link-form checks', () => {
  it('reads back how many other linked forms were checked, and says so at full page coverage', () => {
    const stored = storedCopy(
      crawl('completed', { attempted: 2, measured: 2, rateLimited: 0, failed: 0, notFetched: 0, formChecks: 23, formChecksEligible: 31 })
    );
    expect(stored.coverage).toMatchObject({ formChecks: 23, formChecksEligible: 31 });
    expect(coverageLine(stored)).toBe('Link forms: checked 23 of 31');
  });
});

describe('a stored crawl keeps its sitemap URL checks', () => {
  it('reads back how many sitemap URLs the crawl did not reach were checked, and what the time limit left', () => {
    const stored = storedCopy(
      crawl('completed', {
        attempted: 2,
        measured: 2,
        rateLimited: 0,
        failed: 0,
        notFetched: 0,
        sitemapEligible: 2340,
        sitemapChecked: 10,
        sitemapCap: 10,
        sitemapNotChecked: 0,
      })
    );
    expect(stored.coverage).toMatchObject({ sitemapEligible: 2340, sitemapChecked: 10, sitemapCap: 10, sitemapNotChecked: 0 });
    expect(coverageLine(stored)).toBe('Sitemap: checked 10 of 2,340 URLs the crawl did not reach (limit: max_pages)');

    const cut = storedCopy(
      crawl('completed', {
        attempted: 2,
        measured: 2,
        rateLimited: 0,
        failed: 0,
        notFetched: 0,
        sitemapEligible: 900,
        sitemapChecked: 120,
        sitemapCap: 500,
        sitemapNotChecked: 380,
      })
    );
    expect(coverageLine(cut)).toBe('Sitemap: checked 120 of 900 URLs the crawl did not reach (limit: 500; 380 not checked before the time limit)');
  });
});
