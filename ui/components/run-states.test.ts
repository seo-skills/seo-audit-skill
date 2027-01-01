/** The run screen says what a run is doing and what became of it, in numbers that belong to it. */
import { describe, expect, it } from 'vitest';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { DEFAULTS, cliCommand } from '../lib/run-options.js';
import { AuditList } from './AuditList.js';
import { ProgressStream } from './ProgressStream.js';
import { RunNotices } from './RunNotices.js';
import { IDLE_RUN_STATE, useAuditStore } from '../stores/audit-store.js';
import { startFailure } from '../hooks/useAudit.js';
import { HttpApiError } from '../lib/http-api.js';
import type { AuditSummaryDto, RunState } from '../../electron/shared/ipc-types.js';

const draw = (element: ReactElement) => renderToStaticMarkup(createElement(MemoryRouter, null, element));
const args = (over: object) => ({ url: 'https://x.test/', crawl: true, maxPages: 300, categories: [], ...over }) as unknown as RunState['args'];
const running = (over: Partial<RunState>): RunState => ({
  ...IDLE_RUN_STATE, status: 'running', runId: 'r1', url: 'https://x.test/', startedAt: new Date().toISOString(), ...over,
});
const progress = (run: RunState) => draw(createElement(ProgressStream, { run, onStop: () => {}, onRestartWithoutDelay: () => {} }));
const category = (categoryId: string) => ({ categoryId, categoryName: categoryId, score: 90, passCount: 1, warnCount: 0, failCount: 0, notMeasuredCount: 0, pages: 1 });

describe('a run in progress', () => {
  it('counts a crawl in pages while they are scored, not in categories done once', () => {
    const html = progress(running({
      phase: 'auditing', args: args({}), categories: [category('core'), category('links')],
      crawl: { crawled: 290, total: 290, discovered: 290, maxPages: 300, currentUrl: '', done: true },
      pages: { completed: 29, total: 290, currentUrl: 'https://x.test/a' },
    }));
    expect(html).toContain('29 of 290 pages scored');
    expect(html).toContain('scaleX(0.1)');
    expect(html).not.toContain('categories ·');
  });

  it('counts down to the next try of a host that asked to slow down', () => {
    const run = running({ phase: 'crawling', args: args({}), crawl: { crawled: 3, total: 9, discovered: 9, maxPages: 300, currentUrl: 'https://x.test/a', done: false } });
    const waiting = (seconds: number) => progress({ ...run, waiting: { host: 'x.test', reason: 'rate-limited', status: 429, until: new Date(Date.now() + seconds * 1000).toISOString() } });
    expect(waiting(95)).toMatch(/x\.test asked to slow down \(HTTP 429\)\. Asking again in 1m 3[45]s\./);
    expect(waiting(-1)).toContain('Asking again now.');
    // Said aloud once, without the seconds
    expect(waiting(95)).toMatch(/aria-live="polite">[^<]*asked to slow down \(HTTP 429\); waiting before asking again</);
    expect(progress(run)).not.toContain('slow down');
  });

  it('says that the site sets the pace, for as long as pages are read at it', () => {
    const slow = running({ phase: 'crawling', args: args({}), crawlDelay: { host: 'x.test', delayMs: 10_000, projectedMs: 2_990_000, checks: '' } });
    const read = progress({ ...slow, crawl: { crawled: 3, total: 9, discovered: 9, maxPages: 300, currentUrl: '', done: false } });
    expect(read).toContain('One request every 10s');
    expect(read).toContain('Restart without the delay</button>');
    expect(read).toContain('The crawl may take up to 49m 50s;');
    expect(progress({ ...slow, phase: 'auditing' })).not.toContain('One request every');
  });

  it('says what the pages answered, and the last three problems before the whole log', () => {
    const problem = (n: number) => ({ ruleId: `core-${n}`, name: `Check ${n}`, status: 'fail', message: `Said ${n}`, pageUrl: `https://x.test/p${n}` });
    const run = running({
      phase: 'crawling', args: args({}), byStatus: { '2xx': 1200, '3xx': 30, '4xx': 4, '5xx': 0, other: 0, none: 0 }, recentProblems: [1, 2, 3, 4].map(problem), recentRules: [1, 2, 3, 4].map(problem),
      crawl: { crawled: 1234, total: 3000, discovered: 3000, maxPages: 10_000, currentUrl: 'https://x.test/a', done: false },
    } as never);
    const html = progress(run);
    expect(html).toContain('Read so far');
    expect(html).toContain('1,200');
    const found = html.slice(html.indexOf('Found so far'), html.indexOf('Full log'));
    expect([...found.matchAll(/>Said (\d)/g)].map(([, n]) => n)).toEqual(['4', '3', '2']);
    // An issue is called what the fix queue calls it, not by the name of the check that is right
    const named = progress({ ...run, recentProblems: [{ ...problem(5), ruleName: 'Privacy Policy', issueName: 'Link the privacy policy' }] } as never);
    expect(named).toContain('title="Privacy Policy">Link the privacy policy</span>');
    // One page has no pages to count
    expect(progress({ ...run, args: args({ crawl: false }), crawl: null } as never)).not.toContain('Read so far');
  });

  it('has the same parts before the first page as after it, so that none comes in and moves the others', () => {
    const parts = (html: string) => [...html.matchAll(/<h[12][^>]*id="([^"]+)"/g)].map(([, id]) => id);
    const crawl = (currentUrl: string | null) => ({ crawled: 0, total: 1, discovered: 1, maxPages: 10, currentUrl, done: false });
    const first = running({ phase: 'crawling', args: args({}), crawl: crawl(null) } as never);
    const long = { ruleId: 'core-1', ruleName: 'Check', status: 'fail', message: 'Said. '.repeat(80), pageUrl: `https://x.test/${'long-'.repeat(40)}` };
    const later = { ...first, byStatus: { '2xx': 3, '3xx': 0, '4xx': 0, '5xx': 0, other: 0, none: 0 }, recentProblems: [long], crawl: crawl(long.pageUrl) } as never;
    expect(parts(progress(first))).toEqual(['read-so-far', 'found-so-far']);
    expect(parts(progress(later))).toEqual(parts(progress(first)));
    // What a problem says is cut, and whole under the pointer
    expect(progress(later)).toContain(`truncate text-[var(--color-text-secondary)]" title="${long.message}"`);
  });

  it('counts one page in the categories asked for', () => {
    const html = progress(running({ phase: 'auditing', args: args({ crawl: false, categories: ['core', 'links'] }), categories: [category('core')] }));
    expect(html).toContain('1 of 2 categories');
    expect(html).not.toContain('Accessibility');
  });
});

describe('what became of a run', () => {
  const notice = (over: Partial<RunState>, more: object = {}) =>
    draw(createElement(RunNotices, { run: { ...IDLE_RUN_STATE, runId: 'r1', ...over }, saving: false, saveFailure: null, exportUrl: '/x', onSave: () => {}, onResume: () => {}, onDismiss: () => {}, ...more }));

  it('links to the pages a stopped crawl kept, and says nothing was saved only when nothing was', () => {
    const kept = notice({ status: 'cancelled', auditId: '2026-01-01-abc' });
    expect(kept).toContain('/audits/2026-01-01-abc');
    expect(kept).not.toContain('Nothing was saved');
    expect(notice({ status: 'cancelled' })).toContain('Nothing was saved');
  });

  it('offers to go on only with a crawl that can', () => {
    expect(notice({ status: 'cancelled', auditId: '2026-01-01-abc' })).not.toContain('Resume');
    expect(notice({ status: 'cancelled', auditId: '2026-01-01-abc', resumable: true })).toContain('>Resume</button>');
    expect(notice({ status: 'error', error: { code: 'timeout', message: 'm' }, auditId: '2026-01-01-abc', resumable: true })).toContain('>Resume</button>');
  });

  it('shows the score of a run that was not stored, and offers to store it', () => {
    const html = notice({ status: 'complete', overallScore: 77 });
    expect(html).toContain('>77<');
    expect(html).toContain('Save to history');
    const failed = notice({ status: 'complete', overallScore: 77, saveError: 'disk is full' });
    expect(failed).toContain('disk is full');
    expect(failed).toContain('Retry save');
  });

  it('offers a file of a run that was not stored on both hosts', () => {
    expect(notice({ status: 'complete' })).toContain('<a href="/x" class="btn">Export HTML</a>');
    const desktop = notice({ status: 'complete' }, { exportUrl: null, onExport: () => {}, exportFailure: 'disk is full' });
    expect(desktop).toContain('Export HTML</button>');
    expect(desktop).toContain('disk is full');
  });

  it('is silent about a stored run', () => {
    expect(notice({ status: 'complete', auditId: 'a', overallScore: 77 })).toBe('');
  });

  it('does not offer the last audit as the one a refused start produced', () => {
    useAuditStore.getState().setRunState({ ...IDLE_RUN_STATE, status: 'complete', runId: 'r1', auditId: 'old' });
    useAuditStore.getState().setError({ code: 'unknown', message: 'no' }, 'https://y.test/');
    expect(useAuditStore.getState().run).toMatchObject({ status: 'error', auditId: null, url: 'https://y.test/' });
  });
});

describe('the command of a run', () => {
  const form = (initialOptions: object) =>
    cliCommand('https://x.test/', { ...DEFAULTS, ...initialOptions }, 20, null).join(' ');

  it('prints the flag of the sitemap check and of the sitemap pages', () => {
    expect(form({})).not.toContain('sitemap-urls');
    expect(form({ crawlSitemapUrls: false })).toContain('--no-crawl-sitemap-urls');
    const off = form({ checkSitemapUrls: false });
    expect(off).toContain('--no-check-sitemap-urls');
    expect(off).not.toContain('--no-crawl-sitemap-urls');
  });
});

describe('a run that could not be started', () => {
  it('asks for a reload after a restart, not for a header', () => {
    const said = startFailure(new HttpApiError(401, { code: 'unauthorized', message: 'no valid dashboard token', hint: 'send X-SEOmator-Token' }));
    expect(`${said.message} ${said.hint}`).toContain('Reload the page');
    expect(`${said.message} ${said.hint}`).not.toMatch(/token/i);
  });

  it('keeps the hint of any other refusal', () => {
    expect(startFailure(new HttpApiError(409, { message: 'busy', hint: 'wait' }))).toMatchObject({ message: 'busy', hint: 'wait' });
  });
});

describe('the history', () => {
  const audit = (over: Partial<AuditSummaryDto>) => ({
    auditId: 'a', startUrl: 'https://x.test/', overallScore: 92, pagesAudited: 71, failedCount: 1, warningCount: 1, startedAt: '2026-01-01T00:00:00Z', status: 'completed', ...over,
  }) as AuditSummaryDto;
  const list = (...audits: AuditSummaryDto[]) => draw(createElement(AuditList, { audits, loading: false, linkTo: (id: string) => `/audits/${id}` }));

  it('names an audit that did not finish, and gives a running one no score', () => {
    expect(list(audit({}))).not.toContain('Interrupted');
    expect(list(audit({ status: 'interrupted' }))).toContain('Interrupted');
    const html = list(audit({ status: 'running', overallScore: 0 }));
    expect(html).toContain('Running');
    expect(html).not.toContain('>0<');
  });
});
