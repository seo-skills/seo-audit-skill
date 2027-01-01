/** What the screens draw for states a reader took for something else. */
import { afterEach, describe, expect, it } from 'vitest';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { AuditList } from './AuditList.js';
import { ConfirmDelete } from './ConfirmDelete.js';
import { FixQueue } from './FixQueue.js';
import { PageError, readFailure } from './PageError.js';
import { ProgressStream } from './ProgressStream.js';
import { RunningAudit } from './RunningAudit.js';
import { TrendChart, readTooLittle, scoreScale } from './TrendChart.js';
import { ChangedPages, PageRow, crowding } from './compare/ChangedPages.js';
import { IssueChanges } from './compare/IssueChanges.js';
import { IDLE_RUN_STATE, useAuditStore } from '../stores/audit-store.js';
import { pageListState } from '../lib/page-list.js';
import type { Fix } from '../lib/fixes.js';
import type { AuditMetaDto, AuditSummaryDto, CrawlChanges, RunState, ScoreTrendPointDto } from '../../electron/shared/ipc-types.js';
import { CHANGE_KINDS, type PageChange, type RuleIssueChange } from '../../src/storage/audits-db/crawl-diff-model.js';
import type { AuditResult } from '../../src/types.js';

const draw = (element: ReactElement, at = '/') => renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: [at] }, element));
const crawling = {
  ...IDLE_RUN_STATE, status: 'running', runId: 'r', url: 'https://x.test/', phase: 'crawling', storedAs: 'live',
  args: { url: 'https://x.test/', crawl: true, maxPages: 60, categories: [] },
  crawl: { crawled: 23, total: 40, discovered: 40, maxPages: 60, currentUrl: 'https://x.test/a', done: false },
  categories: [{ categoryId: 'core', categoryName: 'Core', score: 91, passCount: 1, warnCount: 0, failCount: 0, notMeasuredCount: 0, pages: 1 }],
} as unknown as RunState;
// Drawn to text, a component reads the store's first state
const running = (run: RunState) => void Object.assign(useAuditStore.getInitialState(), { run });
afterEach(() => running(IDLE_RUN_STATE));

describe('a failed read', () => {
  const read = { serverGone: false, stale: false, error: null, notFound: false };
  it('is "not found" only when the answer was that there is no such thing', () => {
    expect(readFailure(read)).toBeNull();
    expect(readFailure({ ...read, error: 'database is locked' })).toBe('read-failed');
    expect(readFailure({ ...read, error: 'Audit x not found', notFound: true })).toBe('not-found');
    expect(readFailure({ ...read, serverGone: true, error: 'x' })).toBe('server-gone');
  });
  it('offers to try again and does not say the audit was deleted', () => {
    const html = draw(createElement(PageError, { kind: 'read-failed', onRetry: () => {} }));
    expect(html).toContain('>Retry</button>');
    expect(html).not.toContain('deleted');
    expect(html).toContain('<h1');
  });
});

describe('an audit that is still running', () => {
  it('has no category scores of its first page while it crawls', () => {
    const html = draw(createElement(ProgressStream, { run: crawling, onStop: () => {}, onRestartWithoutDelay: () => {} }));
    expect(html).toContain('23 pages read · 40 found · limit 60');
    expect(html).toContain('data-title="Crawling 23 of 40 found"');
    expect(html).not.toContain('>91<');
  });

  it('counts itself in the history, and leads to the run it is', () => {
    running(crawling);
    const audit = (auditId: string) => ({ auditId, startUrl: 'https://x.test/', startedAt: '2026-12-01T00:00:00Z', status: 'running', overallScore: 0, pagesAudited: 7, failedCount: 0, warningCount: 0 }) as AuditSummaryDto;
    const html = draw(createElement(AuditList, { audits: [audit('live'), audit('other')], loading: false, linkTo: (id: string) => `/audits/${id}` }));
    expect(html).toContain('href="/run"');
    expect(html).toContain('23 of 40 found');
    expect(html).toContain('href="/audits/other"');
    // More than the pages the checks judged
    expect(html).toContain('title="Every URL of the site the audit asked for, redirects and errors included">Pages<');
  });

  it('says so on its own page, with no score', () => {
    running(crawling);
    const audit = { auditId: 'live', domain: 'x.test', startUrl: 'https://x.test/', startedAt: '2026-12-01T00:00:00Z', status: 'running', pagesAudited: 7 } as AuditMetaDto;
    const html = draw(createElement(RunningAudit, { audit, more: null }));
    expect(html).toContain('Still running');
    expect(html).toContain('Watch this run');
    expect(html).not.toContain('Compare');
  });
});

it('asks before deleting as a dialog that says what is lost', () => {
  const html = draw(createElement(ConfirmDelete, { busy: false, onDelete: () => {}, onKeep: () => {} }));
  expect(html).toContain('role="alertdialog"');
  expect(html).toContain('It cannot be undone');
});

describe('the fix queue', () => {
  const fix = (over: Partial<Fix>): Fix =>
    ({ ruleId: 'a', name: 'A', headline: 'Fix A', rest: '', howTo: 'Do it.', message: 'm', messageFrom: null, samples: [], status: 'fail', points: 1, categoryId: 'core', categoryName: 'Core', affectedPages: 3, measuredPages: 9, ...over }) as Fix;
  const queue = (at: string) =>
    draw(createElement(FixQueue, {
      fixes: [fix({}), fix({ ruleId: 'links-depth', name: 'Depth', headline: 'Bring deep pages closer', status: 'warn', message: 'Page is 6 clicks away', messageFrom: 'https://x.test/deep', samples: [{ url: 'https://x.test/deep', message: 'Page is 6 clicks away' }] })],
      totalMissing: 2, result: { url: 'https://x.test/', categoryResults: [] } as unknown as AuditResult, crawl: true, auditId: 'id', capped: false, category: null, onClearCategory: () => {}, onReveal: () => {},
    }), at);

  it('says when what the check saw is one page’s', () => {
    expect(queue('/audits/id')).toContain('On one page: ');
  });
  it('opens and narrows from the address, so Back returns to it', () => {
    const html = queue('/audits/id?find=depth&open=links-depth');
    expect(html).not.toContain('Fix A');
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('Open the issue: all 3 pages');
    expect(html).toContain('href="/audits/id/issues/links-depth"');
  });
});

it('shows what a check saw on each page when the list is that check’s pages', () => {
  const columns = (search: string) => pageListState(new URLSearchParams(search)).query.columns;
  expect(columns('f=issue%3Dcore-title')?.slice(0, 2)).toEqual(['url', 'finding']);
  expect(columns('')).not.toContain('finding');
});

describe('the score trend', () => {
  const point = (score: number, pagesAudited: number, i: number): ScoreTrendPointDto => ({ auditId: `a${i}`, score, date: `2026-12-0${i + 1}T00:00:00Z`, engineVersion: '9', scoringVersion: 5, pagesAudited });
  it('draws one-page audits and crawls as two lines, and says which is which', () => {
    const html = draw(createElement(TrendChart, { points: [point(90, 1, 0), point(61, 500, 1), point(91, 1, 2), point(64, 500, 3)] }));
    expect(html.split('<polyline').length - 1).toBe(2);
    expect(html).toContain('audits of one page');
    expect(html).toContain('90 (one page), 61, 91 (one page), 64');
    expect(html).toContain('href="/audits/a1"');
    expect(html).toContain('500 pages, redirects and errors included');
    expect(html).not.toContain('1 page,');
  });
  it('draws a line from two audits of one kind, and says what is missing before that', () => {
    const drawn = (...points: ScoreTrendPointDto[]) => draw(createElement(TrendChart, { points }));
    const two = drawn(point(61, 500, 0), point(64, 510, 1));
    expect(two.split('<polyline').length - 1).toBe(1);
    expect(two).not.toContain('starts a line');
    expect(drawn(point(61, 500, 0))).toContain('One score of this site so far. The next audit starts a line.');
    const mixed = drawn(point(90, 1, 0), point(61, 500, 1));
    expect(mixed).not.toContain('<svg');
    expect(mixed).toContain('One crawl and one audit of one page so far.');
  });
  it('leaves out a crawl that read too little of the site, as the report does, and names it', () => {
    const cut = { ...point(95, 1, 1), crawl: true };
    const html = draw(createElement(TrendChart, { points: [point(61, 500, 0), cut, point(64, 510, 2)] }));
    expect(html).toContain('Score history: 61, 64');
    expect(html).toMatch(/Without [^<]*2026[^<]*\(1 page\)[^<]*: read too little of the site\./);
    // Read less than the one before it, which may be a site that broke: it stays, as in Compare
    expect(readTooLittle([point(61, 500, 0), cut])).toEqual([]);
    // Nothing better to hold the last one against
    expect(readTooLittle([cut, point(61, 500, 2)])).toEqual([]);
    expect(readTooLittle([point(61, 500, 0), cut, { ...cut, auditId: 'b' }, point(64, 510, 3)]).map(({ auditId }) => auditId)).toEqual(['a1', 'b']);
  });
  it('has a scale the movement can be seen on', () => {
    expect(scoreScale([72, 75, 71])).toEqual([60, 80]);
    expect(scoreScale([99, 100, 100])).toEqual([80, 100]);
    expect(scoreScale([0, 3])).toEqual([0, 20]);
  });
});

describe('compare', () => {
  const kinds = (over: object) => ({ ...Object.fromEntries(CHANGE_KINDS.map(({ kind }) => [kind, 0])), ...over }) as Record<(typeof CHANGE_KINDS)[number]['kind'], number>;
  const rule = { ruleId: 'core-title', ruleName: 'Title present', before: 1, after: 2, appeared: 1, resolved: 0, onNewPages: 0, onBrokenPages: 0, onGonePages: 0, onErrorPages: 0, onUnseenPages: 0, notMeasuredNow: 0, noPageNow: 0, newlyMeasured: 0, stayed: 1, worse: 0, lighter: 0, advisory: false, categoryId: 'core', change: 1, whyNotMeasured: null } as RuleIssueChange;
  const changes = { currentAuditId: 'b', previousAuditId: 'a', issues: [rule], pages: { before: 500, after: 1181, both: 500, changed: 700, kinds: kinds({ new: 681, title: 19 }) } } as unknown as CrawlChanges;

  it('lists many new URLs after the pages that changed, counts them, says why, and can leave them out', () => {
    expect(crowding(changes.pages.kinds)).toEqual(['new']);
    expect(crowding(kinds({ new: 3 }))).toEqual([]);
    const list = (at: string) => draw(createElement(ChangedPages, { changes, pageLimits: { previous: '500', current: '1200' } }), at);
    expect(list('/compare/b/a')).toMatch(/681 new URLs are at the end of this list, after the pages that changed: the page limit went from 500 to 1200.*Leave them out/);
    expect(list('/compare/b/a?urls=changed')).toMatch(/681 new URLs are left out of this list.*List them too/);
    expect(list('/compare/b/a?rule=core-title&all=1')).toContain('>Title present</span>');
  });

  it('marks the issue whose pages are listed', () => {
    const html = draw(createElement(IssueChanges, { changes }), '/compare/b/a?rule=core-title&all=1');
    expect(html).toContain('aria-current="true"');
  });

  it('says on each page what became of that issue', () => {
    const page = (change: string | null) =>
      ({ url: 'https://x.test/a', presence: 'both', kinds: [], facts: [], metrics: [], issues: change ? [{ ruleId: 'core-title', change, before: null, after: 'fail' }] : [] }) as unknown as PageChange;
    const row = (change: string | null) => draw(createElement('table', null, createElement('tbody', null, createElement(PageRow, { page: page(change), link: { to: '/x' }, rule: { id: 'core-title', name: 'Title present' } }))));
    expect(row('appeared')).toContain('Appeared');
    expect(row(null)).toContain('Still there');
  });
});
