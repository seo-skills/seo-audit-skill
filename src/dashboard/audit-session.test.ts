import { describe, it, expect, vi } from 'vitest';
import {
  AuditSession,
  normalizeRunArgs,
  MAX_RECENT_PROBLEMS,
  MAX_RECENT_RULES,
  DEFAULT_CAPABILITIES,
  RUN_RETENTION_MS,
} from './audit-session.js';
import type { RunState } from './audit-session.js';
import { AuditAbortedError, AuditError } from '../shared/errors.js';
import type { Auditor, AuditorOptions } from '../audit/auditor.js';
import type { saveAuditToDatabase } from '../storage/save-audit.js';
import type { AuditResult } from '../types.js';

const URL_UNDER_TEST = 'https://session.test/';

function makeResult(url = URL_UNDER_TEST): AuditResult {
  return {
    url,
    overallScore: 77,
    categoryResults: [
      {
        categoryId: 'core',
        score: 80,
        passCount: 2,
        warnCount: 1,
        failCount: 0,
        notMeasuredCount: 0,
        results: [
          { ruleId: 'core-title', status: 'pass', score: 100, message: 'ok', weight: 1 },
          { ruleId: 'core-h1', status: 'warn', score: 50, message: 'meh', weight: 1 },
        ],
      },
    ],
    timestamp: new Date().toISOString(),
    crawledPages: 1,
  };
}

/**
 * A stand-in Auditor whose run resolves when the test says so, exposing the
 * callbacks the session wired up.
 */
function makeFakeAuditor() {
  let captured: AuditorOptions = {};
  let settle!: (result: AuditResult) => void;
  let reject!: (error: unknown) => void;
  const pending = new Promise<AuditResult>((res, rej) => {
    settle = res;
    reject = rej;
  });

  const createAuditor = (options: AuditorOptions): Auditor => {
    captured = options;
    return {
      audit: () => pending,
      auditWithCrawl: () => pending,
    } as unknown as Auditor;
  };

  return {
    createAuditor,
    settle,
    reject,
    callbacks: () => captured,
  };
}

describe('normalizeRunArgs', () => {
  it('refuses a category it does not know, where dropping it would audit all of them', () => {
    expect(() => normalizeRunArgs({ url: URL_UNDER_TEST, categories: ['core', 'not-a-category'] }, DEFAULT_CAPABILITIES)).toThrow(/^Unknown category: "not-a-category"\. Valid: core, /);
  });

  it('clamps numbers and keeps the categories asked for', () => {
    const args = normalizeRunArgs(
      {
        url: URL_UNDER_TEST,
        crawl: true,
        maxPages: 99999,
        concurrency: 0,
        timeout: 5,
        categories: ['core', 'perf', 'core'],
      },
      DEFAULT_CAPABILITIES
    );
    expect(args.maxPages).toBe(10_000);
    expect(args.concurrency).toBe(1);
    expect(args.timeout).toBe(1000);
    expect(args.categories).toEqual(['core', 'perf']);
    expect(args.crawl).toBe(true);
  });

  it('rejects anything that is not an http(s) URL', () => {
    expect(() => normalizeRunArgs({ url: 'not a url' }, DEFAULT_CAPABILITIES)).toThrow(/valid URL/);
    expect(() => normalizeRunArgs({ url: 'file:///etc/passwd' }, DEFAULT_CAPABILITIES)).toThrow(/http and https/);
    expect(() => normalizeRunArgs({ url: 'javascript:alert(1)' }, DEFAULT_CAPABILITIES)).toThrow(/http and https/);
  });

  it('turns off what the build cannot do rather than failing', () => {
    const args = normalizeRunArgs(
      { url: URL_UNDER_TEST, measureCwv: true, mobile: true, simulateInteraction: true, save: true },
      {
        browserRender: false,
        mobileParity: false,
        simulateInteraction: false,
        persistence: false,
        imageSizing: false,
        accessibilityEngine: false,
        codeCoverage: false,
        phoneLayout: false,
      }
    );
    expect(args.measureCwv).toBe(false);
    expect(args.mobile).toBe(false);
    expect(args.simulateInteraction).toBe(false);
    expect(args.save).toBe(false);
  });

  // Regression: ISSUE-002 — a run request without measureCwv started a browser render
  // Found by /qa on 2026-11-11
  // Report: .gstack/qa-reports/run-20261111T093935Z/qa-report-seomator-audit-2026-11-11.md
  // The run form sends measureCwv: false by default, but `serve --audit` and any
  // API caller that left the field out got a render. The render is opt-in on
  // every surface now, so leaving it out means the same as sending false.
  it('defaults to saving, without a browser render', () => {
    const args = normalizeRunArgs({ url: URL_UNDER_TEST }, DEFAULT_CAPABILITIES);
    expect(args.measureCwv).toBe(false);
    expect(args.mobile).toBe(false);
    expect(args.simulateInteraction).toBe(false);
    expect(args.save).toBe(true);
    expect(args.crawl).toBe(false);
    expect(args.maxPages).toBe(10);
  });
});

describe('normalizeRunArgs — the CLI options the run form now offers', () => {
  it('carries staging, refresh, ignore-crawl-delay and a crawl time limit', () => {
    const args = normalizeRunArgs(
      { url: URL_UNDER_TEST, staging: true, refresh: true, ignoreCrawlDelay: true, maxDuration: 120 },
      DEFAULT_CAPABILITIES
    );
    expect(args).toMatchObject({ staging: true, refresh: true, ignoreCrawlDelay: true, maxDuration: 120 });
  });

  it('leaves them off, and the session limit in charge, when they are not sent', () => {
    expect(normalizeRunArgs({ url: URL_UNDER_TEST }, DEFAULT_CAPABILITIES)).toMatchObject({
      staging: false,
      refresh: false,
      ignoreCrawlDelay: false,
      maxDuration: null,
    });
  });

  it('hands them to the auditor', () => {
    const fake = makeFakeAuditor();
    const session = new AuditSession({
      source: 'dashboard',
      capabilities: DEFAULT_CAPABILITIES,
      createAuditor: fake.createAuditor,
      auditorOptions: { externalLinks: { timeoutMs: 5000 } },
    });
    void session.start({ url: URL_UNDER_TEST, staging: true, refresh: true, ignoreCrawlDelay: true, maxDuration: 90 });
    const options = fake.callbacks();
    expect(options.staging).toBe(true);
    expect(options.respectCrawlDelay).toBe(false);
    expect(options.maxDurationMs).toBe(90_000);
    expect(options.perHostConcurrency).toBe(2);
    // The host's link settings are kept; only refresh is added
    expect(options.externalLinks).toEqual({ timeoutMs: 5000, refresh: true });
    session.cancel();
  });
});

describe('normalizeRunArgs — checking sitemap URLs a crawl did not reach', () => {
  it('keeps an explicit false for a crawl, and drops it for a single page', () => {
    expect(normalizeRunArgs({ url: URL_UNDER_TEST, crawl: true, checkSitemapUrls: false }, DEFAULT_CAPABILITIES).checkSitemapUrls).toBe(false);
    expect(normalizeRunArgs({ url: URL_UNDER_TEST, crawl: true }, DEFAULT_CAPABILITIES).checkSitemapUrls).toBeUndefined();
    expect(normalizeRunArgs({ url: URL_UNDER_TEST, checkSitemapUrls: false }, DEFAULT_CAPABILITIES).checkSitemapUrls).toBeUndefined();
  });

  it("hands false to the auditor, and otherwise leaves the host's choice", () => {
    for (const [args, host, expected] of [
      [{ crawl: true, checkSitemapUrls: false }, undefined, false],
      [{ crawl: true }, false, false],
      [{ crawl: true }, undefined, undefined],
    ] as const) {
      const fake = makeFakeAuditor();
      const session = new AuditSession({
        source: 'dashboard',
        capabilities: DEFAULT_CAPABILITIES,
        createAuditor: fake.createAuditor,
        ...(host !== undefined && { auditorOptions: { checkSitemapUrls: host } }),
      });
      void session.start({ url: URL_UNDER_TEST, ...args });
      expect(fake.callbacks().checkSitemapUrls).toBe(expected);
      session.cancel();
    }
  });
});

describe('AuditSession', () => {
  it('reserves the run slot synchronously', () => {
    const fake = makeFakeAuditor();
    const session = new AuditSession({
      source: 'dashboard',
      createAuditor: fake.createAuditor,
      saveAudit: vi.fn(),
    });

    const first = session.start({ url: URL_UNDER_TEST, save: false });
    // Same tick: the second caller must lose, not start a parallel audit
    expect(() => session.start({ url: URL_UNDER_TEST })).toThrow(/already running/);
    expect(session.isRunning()).toBe(true);

    fake.settle(makeResult());
    return first.then(() => {
      expect(session.isRunning()).toBe(false);
    });
  });

  it('gives a late subscriber the current state immediately', async () => {
    const fake = makeFakeAuditor();
    const session = new AuditSession({ source: 'dashboard', createAuditor: fake.createAuditor });

    const run = session.start({ url: URL_UNDER_TEST, save: false });
    fake.callbacks().onPageComplete?.(URL_UNDER_TEST, 1, 1);

    const seen: RunState[] = [];
    session.subscribe((s) => seen.push(s));
    expect(seen).toHaveLength(1);
    expect(seen[0]!.status).toBe('running');
    expect(seen[0]!.pages.completed).toBe(1);

    fake.settle(makeResult());
    await run;
    expect(seen[seen.length - 1]!.status).toBe('complete');
  });

  it('keeps one row per category however many pages it is scored on', async () => {
    const fake = makeFakeAuditor();
    const session = new AuditSession({ source: 'dashboard', createAuditor: fake.createAuditor });
    const run = session.start({ url: URL_UNDER_TEST, crawl: true, maxPages: 5, save: false });

    const category = makeResult().categoryResults[0]!;
    for (let page = 0; page < 5; page++) {
      fake.callbacks().onCategoryComplete?.('core', 'Core SEO', category);
    }

    expect(session.getState().categories).toHaveLength(1);
    expect(session.getState().categories[0]!.pages).toBe(5);
    expect(session.getState().categories[0]!.categoryName).toBe('Core SEO');

    fake.settle(makeResult());
    await run;
  });

  it('bounds the rule feed', async () => {
    const fake = makeFakeAuditor();
    const session = new AuditSession({ source: 'dashboard', createAuditor: fake.createAuditor });
    const run = session.start({ url: URL_UNDER_TEST, save: false });

    for (let i = 0; i < MAX_RECENT_RULES * 3; i++) {
      fake.callbacks().onRuleComplete?.(`rule-${i}`, `Rule ${i}`, {
        ruleId: `rule-${i}`,
        status: 'pass',
        score: 100,
        message: 'ok',
      });
    }

    const { recentRules } = session.getState();
    expect(recentRules).toHaveLength(MAX_RECENT_RULES);
    expect(recentRules[recentRules.length - 1]!.ruleId).toBe(`rule-${MAX_RECENT_RULES * 3 - 1}`);

    fake.settle(makeResult());
    await run;
  });

  it('keeps the last issues beside the rules, with their page and without what was not measured', async () => {
    const fake = makeFakeAuditor();
    const session = new AuditSession({ source: 'dashboard', createAuditor: fake.createAuditor });
    const run = session.start({ url: URL_UNDER_TEST, save: false });
    const rule = (i: number, status: 'pass' | 'warn' | 'fail', more = {}) =>
      fake.callbacks().onRuleComplete?.(`rule-${i}`, `Rule ${i}`, { ruleId: `rule-${i}`, status, score: 0, message: 'said', weight: 1, details: { pageUrl: `${URL_UNDER_TEST}${i}` }, ...more });

    rule(1, 'pass');
    rule(2, 'warn', { weight: 0 });
    rule(3, 'warn', { advisory: true });
    expect(session.getState().recentProblems).toEqual([{ ruleId: 'rule-3', ruleName: 'Rule 3', issueName: 'Rule 3', status: 'warn', message: 'said', pageUrl: `${URL_UNDER_TEST}3`, advisory: true }]);
    // The same name as the fix queue has; a check that passed has no issue to name
    fake.callbacks().onRuleComplete?.('eeat-privacy-policy', 'Privacy Policy', { ruleId: 'eeat-privacy-policy', status: 'warn', score: 50, message: 'No privacy policy link found', weight: 1 });
    expect(session.getState().recentProblems.at(-1)).toMatchObject({ ruleName: 'Privacy Policy', issueName: 'Link the privacy policy on every page, for example in the footer' });
    expect(session.getState().recentRules.at(-1)!.issueName).toBeTruthy();
    expect(session.getState().recentRules[0]).not.toHaveProperty('issueName');
    for (let i = 4; i < 4 + MAX_RECENT_PROBLEMS; i++) rule(i, 'fail');
    const { recentProblems, recentRules } = session.getState();
    expect(recentProblems.map((problem) => problem.ruleId)).toEqual(Array.from({ length: MAX_RECENT_PROBLEMS }, (_, i) => `rule-${i + 4}`));
    expect(recentRules).toHaveLength(4 + MAX_RECENT_PROBLEMS);

    fake.settle(makeResult());
    await run;
  });

  it('tracks crawl discovery, then switches to scoring', async () => {
    const fake = makeFakeAuditor();
    const session = new AuditSession({ source: 'dashboard', createAuditor: fake.createAuditor });
    const run = session.start({ url: URL_UNDER_TEST, crawl: true, maxPages: 20, save: false });

    expect(session.getState().phase).toBe('crawling');
    fake.callbacks().onCrawlProgress?.({
      crawled: 3,
      total: 12,
      discovered: 30,
      maxPages: 20,
      currentUrl: 'https://session.test/a',
      done: false,
    });
    expect(session.getState().crawl).toMatchObject({ crawled: 3, total: 12, discovered: 30 });

    fake.callbacks().onCrawlProgress?.({
      crawled: 7,
      total: 7,
      discovered: 30,
      maxPages: 20,
      currentUrl: '',
      done: true,
    });
    expect(session.getState().phase).toBe('auditing');
    expect(session.getState().pages.total).toBe(7);

    fake.settle(makeResult());
    await run;
  });

  it('says which host it waits for and until when, and no longer once a page came after that', () => {
    const fake = makeFakeAuditor();
    let now = new Date('2026-01-01T00:00:00Z');
    const session = new AuditSession({ source: 'dashboard', createAuditor: fake.createAuditor, now: () => now });
    void session.start({ url: URL_UNDER_TEST, crawl: true, maxPages: 20, save: false }).catch(() => {});
    const progress = { crawled: 1, total: 2, discovered: 2, maxPages: 20, currentUrl: URL_UNDER_TEST, done: false };

    fake.callbacks().onCrawlDelay?.({ host: 'x.test', delayMs: 10_000, requestedMs: 10_000, capped: false, projectedMs: 190_000, sitemapChecks: 3 });
    expect(session.getState().crawlDelay).toEqual({ host: 'x.test', delayMs: 10_000, projectedMs: 190_000, checks: '3 sitemap URL checks' });

    fake.callbacks().onWaiting?.({ host: 'x.test', waitMs: 30_000, reason: 'rate-limited', status: 429 });
    expect(session.getState().waiting).toEqual({ host: 'x.test', reason: 'rate-limited', status: 429, until: '2026-01-01T00:00:30.000Z' });
    // A page asked for before the wait still comes in
    now = new Date('2026-01-01T00:00:05Z');
    fake.callbacks().onCrawlProgress?.(progress);
    expect(session.getState().waiting?.host).toBe('x.test');
    now = new Date('2026-01-01T00:00:31Z');
    fake.callbacks().onCrawlProgress?.(progress);
    expect(session.getState().waiting).toBeUndefined();
    expect(session.getState().activity).toBeNull();

    fake.reject(new Error('done'));
  });

  it('says how far the link checks are and which host they wait for, for the dashboard and the desktop app', async () => {
    const fake = makeFakeAuditor();
    const now = new Date('2026-01-01T00:00:00Z');
    const session = new AuditSession({ source: 'dashboard', createAuditor: fake.createAuditor, now: () => now });
    const run = session.start({ url: URL_UNDER_TEST, crawl: true, maxPages: 20, save: false });
    const parts = [{ kind: 'own-links' as const, checked: 3, total: 40 }];
    const refusing = { host: 'x.test', reason: 'rate-limited' as const, status: 429, until: now.getTime() + 60_000 };

    fake.callbacks().onLinkChecks?.({ parts, waits: [refusing], givenUp: [], done: false });
    expect(session.getState().activity).toBe('Checking own links 3 of 40');
    expect(session.getState().waiting).toEqual({ ...refusing, until: '2026-01-01T00:01:00.000Z' });
    fake.callbacks().onLinkChecks?.({ parts, waits: [{ host: 'y.test', reason: 'no-answer', unanswered: 2 }], givenUp: [], done: false });
    expect(session.getState().waiting).toEqual({ host: 'y.test', reason: 'no-answer', unanswered: 2, until: now.toISOString() });
    fake.callbacks().onLinkChecks?.({ parts, waits: [], givenUp: [], done: true });
    expect(session.getState()).toMatchObject({ activity: null });
    expect(session.getState().waiting).toBeUndefined();
    expect(session.getState().linkChecks).toBeUndefined();

    fake.settle(makeResult());
    await run;
  });

  it('says what the status checks after the pages are doing, and stops when they end', async () => {
    const fake = makeFakeAuditor();
    const session = new AuditSession({ source: 'dashboard', createAuditor: fake.createAuditor });
    const run = session.start({ url: URL_UNDER_TEST, crawl: true, maxPages: 20, save: false });

    fake.callbacks().onStatusChecks?.({ kind: 'link-forms', checked: 2, total: 5, done: false });
    expect(session.getState().activity).toBe('Checking link forms: 2 of 5');
    fake.callbacks().onStatusChecks?.({ kind: 'sitemap-urls', checked: 12, total: 120, done: false });
    expect(session.getState().activity).toBe('Checking sitemap URLs: 12 of 120');
    expect(session.getState().checks).toEqual({ kind: 'sitemap-urls', checked: 12, total: 120, done: false });

    fake.callbacks().onStatusChecks?.({ kind: 'sitemap-urls', checked: 120, total: 120, done: true });
    expect(session.getState().activity).toBeNull();
    expect(session.getState().checks).toBeUndefined();

    fake.settle(makeResult());
    await run;
  });

  it('stores the finished audit with its provenance and reports the audit id', async () => {
    const fake = makeFakeAuditor();
    const saveAudit: typeof saveAuditToDatabase = vi.fn(() => ({
      auditId: '2026-09-03-aaa111',
      id: 1,
      domain: 'session.test',
      previousAuditId: null,
    }));
    const session = new AuditSession({
      source: 'desktop',
      createAuditor: fake.createAuditor,
      saveAudit,
    });

    const run = session.start({ url: URL_UNDER_TEST, crawl: true, maxPages: 4 });
    fake.settle(makeResult());
    const outcome = await run;

    expect(saveAudit).toHaveBeenCalledOnce();
    expect(vi.mocked(saveAudit).mock.calls[0]?.[1]).toMatchObject({
      source: 'desktop',
      run: { crawl: true, maxPages: 4 },
    });
    expect(outcome.saved?.auditId).toBe('2026-09-03-aaa111');
    expect(session.getState().auditId).toBe('2026-09-03-aaa111');
    expect(session.getState().status).toBe('complete');
    expect(outcome.ruleMetadata['core-title']).toBeDefined();
  });

  it('keeps the result when it cannot be stored', async () => {
    const fake = makeFakeAuditor();
    const session = new AuditSession({
      source: 'dashboard',
      createAuditor: fake.createAuditor,
      saveAudit: (() => {
        throw new Error('disk is full');
      }) as never,
    });

    const run = session.start({ url: URL_UNDER_TEST });
    fake.settle(makeResult());
    const outcome = await run;

    expect(outcome.saveError).toBe('disk is full');
    expect(outcome.saved).toBeNull();
    // The state is all a client sees: the score, and why there is no audit to open
    expect(session.getState()).toMatchObject({ status: 'complete', auditId: null, overallScore: 77, saveError: 'disk is full' });
  });

  it('reports a cancellation as cancelled, not as an error', async () => {
    const fake = makeFakeAuditor();
    const session = new AuditSession({ source: 'dashboard', createAuditor: fake.createAuditor });
    const run = session.start({ url: URL_UNDER_TEST, save: false });

    expect(session.cancel()).toBe(true);
    expect(fake.callbacks().signal?.aborted).toBe(true);
    // A second cancel is a no-op rather than an error
    expect(session.cancel()).toBe(false);

    fake.reject(new AuditAbortedError());
    await expect(run).rejects.toBeInstanceOf(AuditAbortedError);
    expect(session.getState().status).toBe('cancelled');
    expect(session.getState().error).toBeNull();
    expect(session.isRunning()).toBe(false);

    // The slot is free again
    const second = session.start({ url: URL_UNDER_TEST, save: false });
    expect(session.isRunning()).toBe(true);
    session.cancel();
    await expect(second).rejects.toBeTruthy();
  });

  it('classifies a failure into a code and a hint', async () => {
    const fake = makeFakeAuditor();
    const session = new AuditSession({ source: 'dashboard', createAuditor: fake.createAuditor });
    const run = session.start({ url: URL_UNDER_TEST, save: false });

    fake.reject(new AuditError('non-html', 'https://session.test/ returned application/json, which is not an HTML page'));
    await expect(run).rejects.toBeInstanceOf(AuditError);

    const { error, status } = session.getState();
    expect(status).toBe('error');
    expect(error?.code).toBe('non-html');
    expect(error?.hint).toContain('HTML page');
  });

  it('retains a finished run, then forgets it', async () => {
    const fake = makeFakeAuditor();
    let now = new Date('2026-09-03T10:00:00Z');
    const session = new AuditSession({
      source: 'dashboard',
      createAuditor: fake.createAuditor,
      now: () => now,
    });

    const run = session.start({ url: URL_UNDER_TEST, save: false });
    const runId = session.getState().runId!;
    fake.settle(makeResult());
    await run;

    expect(session.getResult(runId)).not.toBeNull();

    // Just inside the window
    now = new Date(now.getTime() + RUN_RETENTION_MS - 1000);
    expect(session.getResult(runId)).not.toBeNull();

    // Past it: a dashboard left open overnight is not holding a result
    now = new Date(now.getTime() + 2000);
    expect(session.getResult(runId)).toBeNull();
    expect(session.getLastOutcome()).toBeNull();
  });

  it('a new run replaces what was retained', async () => {
    const fake = makeFakeAuditor();
    const session = new AuditSession({ source: 'dashboard', createAuditor: fake.createAuditor });

    const first = session.start({ url: URL_UNDER_TEST, save: false });
    const firstId = session.getState().runId!;
    fake.settle(makeResult());
    await first;
    expect(session.getResult(firstId)).not.toBeNull();

    const second = makeFakeAuditor();
    const next = new AuditSession({ source: 'dashboard', createAuditor: second.createAuditor });
    void next;

    session.start({ url: URL_UNDER_TEST, save: false }).catch(() => {});
    expect(session.getResult(firstId)).toBeNull();
    session.cancel();
  });

  it('retries a failed save with the same result and provenance', async () => {
    const fake = makeFakeAuditor();
    let attempt = 0;
    const saveAudit: typeof saveAuditToDatabase = vi.fn(() => {
      attempt++;
      if (attempt === 1) throw new Error('database is locked');
      return { auditId: '2026-09-03-retry1', id: 7, domain: 'session.test', previousAuditId: null };
    });
    const session = new AuditSession({ source: 'dashboard', createAuditor: fake.createAuditor, saveAudit });

    const run = session.start({ url: URL_UNDER_TEST, crawl: true, maxPages: 6 });
    const runId = session.getState().runId!;
    fake.settle(makeResult());
    const outcome = await run;

    expect(outcome.saveError).toBe('database is locked');
    expect(session.getState().auditId).toBeNull();

    const saved = session.persist(runId);

    expect(saved?.auditId).toBe('2026-09-03-retry1');
    expect(session.getState()).toMatchObject({ auditId: '2026-09-03-retry1', saveError: null });
    expect(session.getResult(runId)?.saveError).toBeUndefined();
    // The retry records what the run actually did, not a default
    expect(vi.mocked(saveAudit).mock.calls[1]?.[1]).toMatchObject({
      source: 'dashboard',
      run: { crawl: true, maxPages: 6 },
    });

    // Saving twice is a no-op rather than a duplicate row
    expect(session.persist(runId)).toBeNull();
  });

  it('cannot persist a run that is not retained', () => {
    const session = new AuditSession({ source: 'dashboard' });
    expect(session.persist('2026-09-03-nothing')).toBeNull();
  });

  it('cancel() on an idle session does nothing', () => {
    const session = new AuditSession({ source: 'dashboard' });
    expect(session.cancel()).toBe(false);
    expect(session.getState().status).toBe('idle');
  });
});

describe('normalizeRunArgs — what a crawl covers', () => {
  const wide = { url: URL_UNDER_TEST, crawl: true, includeSubdomains: true, excludeHosts: [' old.example.com '], maxPagesPerHost: 20, measureCwv: true, phoneLayout: true };

  it('keeps it for a crawl, and none of it for a single page', () => {
    expect(normalizeRunArgs(wide, DEFAULT_CAPABILITIES)).toMatchObject({ includeSubdomains: true, excludeHosts: ['old.example.com'], maxPagesPerHost: 20, phoneLayout: true });
    const single = normalizeRunArgs({ ...wide, crawl: false }, DEFAULT_CAPABILITIES);
    for (const key of ['includeSubdomains', 'hosts', 'excludeHosts', 'maxPagesPerHost', 'phoneLayout']) expect(single).not.toHaveProperty(key);
  });

  it('leaves out what changes nothing: a limit of hosts without other hosts, a phone layout this build cannot take', () => {
    const narrow = normalizeRunArgs({ ...wide, includeSubdomains: false }, { ...DEFAULT_CAPABILITIES, phoneLayout: false });
    for (const key of ['includeSubdomains', 'excludeHosts', 'maxPagesPerHost', 'phoneLayout']) expect(narrow).not.toHaveProperty(key);
  });

  it('refuses an entry that is not a host', () => {
    expect(() => normalizeRunArgs({ url: URL_UNDER_TEST, crawl: true, hosts: ['https://docs.test'] }, DEFAULT_CAPABILITIES)).toThrow(/hosts: "https:/);
  });
});
