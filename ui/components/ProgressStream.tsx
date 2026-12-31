/**
 * A run while it is running (DESIGN.md, run screen).
 *
 * The agent is `crawling` — the one loop in the product, and only while a run
 * is live — beside one sentence that says what it is doing. The phase is the
 * headline, a 2px orange line shows the work done, and the right column is the
 * run's scope and Stop. Under the line: how the pages read so far answered, the
 * last three problems, and every event of late in a closed row. Nothing is ranked yet: the fix queue appears once,
 * complete, when the run ends, so rows never re-sort under the reader.
 *
 * Driven by the run state streamed from the server or the main process, so a
 * crawl shows one row per category rather than one per category per page.
 */

import { useEffect, useState } from 'react';
import type { RunState } from '../../electron/shared/ipc-types.js';
import { pageLabel } from '../../src/pages/page-label.js';
import { runTiming, formatDuration } from '../lib/eta.js';
import { Agent } from './Logo.js';
import { CATEGORY_NAMES, issueNameOf } from '../lib/fixes.js';
import { runProgress } from '../lib/run-progress.js';
import { crawlDelay, rateLimit } from '../lib/run-waits.js';
import { StatusShape } from './Status.js';
import { ClosedRow, ClosedRows, Distribution, PAGES, type ChartTone } from './charts/index.js';
import { hasCategoryScore } from '@core/scoring/category-score.js';

/** In the order and the colours of the report's own chart */
const STATUS_PARTS: ReadonlyArray<{ id: keyof NonNullable<RunState['byStatus']>; label: string; tone: ChartTone }> = [
  { id: '2xx', label: '2xx', tone: 'neutral' },
  { id: '3xx', label: '3xx', tone: 'neutral' },
  { id: 'other', label: 'Other', tone: 'neutral' },
  { id: '4xx', label: '4xx', tone: 'fail' },
  { id: '5xx', label: '5xx', tone: 'fail' },
  { id: 'none', label: 'No answer', tone: 'fail' },
];

/** What one check found, on one page */
function Event({ event, page }: { event: RunState['recentRules'][number] & { advisory?: true }; page: string | null }) {
  return (
    <li className="flex items-baseline gap-3 px-3 py-2.5 [&+li]:border-t border-[var(--color-border)] text-[13px] min-w-0">
      <span className="status shrink-0 translate-y-[1px]">
        <StatusShape status={event.advisory ? 'advisory' : event.status} />
      </span>
      <span className="min-w-0 [overflow-wrap:anywhere]">
        <span className="font-medium" title={event.ruleName}>{issueNameOf(event)}</span>{' '}
        <span className="text-[var(--color-text-secondary)]">{event.message}</span>
        {page && <span className="figure text-xs text-[var(--color-text-muted)]"> {page}</span>}
      </span>
    </li>
  );
}

interface ProgressStreamProps {
  run: RunState;
  onStop: () => void;
  /** Stop, and start again without the site's Crawl-delay */
  onRestartWithoutDelay: () => void;
}

// All 20 categories in audit order
const ALL_CATEGORIES = [
  'core', 'technical', 'perf', 'links', 'images', 'security', 'crawl', 'schema', 'a11y', 'content',
  'social', 'eeat', 'url', 'mobile', 'i18n', 'legal', 'js', 'redirect', 'htmlval', 'geo',
];

function hostOf(url: string | null): string {
  if (!url) return 'the site';
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

export function ProgressStream({ run, onStop, onRestartWithoutDelay }: ProgressStreamProps) {
  // Elapsed has to advance between server events, which arrive per page — on a
  // slow page that is tens of seconds of a frozen clock, which is exactly when
  // a reader starts wondering whether the run has died.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const scores = new Map(run.categories.map((c) => [c.categoryId, hasCategoryScore(c) ? c.score : null]));
  const crawling = run.phase === 'crawling' && run.crawl !== null;

  // A crawl counts pages, first read and then scored: its categories are all
  // done after the first page. One page counts the categories asked for.
  const args = run.args;
  const multiPage = Boolean(args?.crawl);
  const severalHosts = Boolean(args?.includeSubdomains || args?.hosts?.length);
  const categories = args?.categories?.length ? ALL_CATEGORIES.filter((id) => args.categories.includes(id)) : ALL_CATEGORIES;
  const { value, total, unit, short, sentence: progress } = runProgress(run);
  const currentUrl = crawling ? run.crawl?.currentUrl : run.pages.currentUrl;
  const host = hostOf(run.url);

  const timing = runTiming({
    startedAt: run.startedAt,
    firstPageAt: run.firstPageAt,
    lastPageAt: run.lastPageAt,
    completed: run.pages.completed,
    total: run.pages.total,
    crawling,
    now,
  });

  const limited = rateLimit(run, now);
  const delay = crawlDelay(run);
  // Under a Crawl-delay the block below says what the activity says, and the sentence is free for the page
  const activity = delay && !run.checks ? null : run.activity;
  const sentence = limited
    ? `${limited.sentence}${run.linkChecks && activity ? ` ${activity}.` : ''}`
    : activity
      ? `${activity}.`.replace(/\.\.$/, '.')
      : currentUrl
        ? `${multiPage && !crawling ? 'Scoring' : delay ? 'Waiting to read' : 'Reading'} ${pageLabel(currentUrl, severalHosts, { query: true })}.`
        : multiPage && !crawling
          ? 'Scoring the pages.'
          : 'Starting the run.';

  const read = run.byStatus && STATUS_PARTS.map(({ id, label, tone }) => ({ id, label, tone, value: run.byStatus![id], to: null })).filter(({ value }) => value > 0);
  // The last three, the newest first
  const found = run.recentProblems.slice(-3).reverse();

  return (
    <div className="grid lg:grid-cols-[8fr_4fr] min-h-[440px]">
      <div className="py-10 lg:pr-12 min-w-0">
        {/*
          The live region is this line and not the panel around it. With
          `aria-live` on the whole section a screen reader re-announced every
          element in it each time any one of them changed, which during a crawl
          is hundreds of times. This text changes only when the count does.
        */}
        <p className="sr-only" aria-live="polite">
          {crawling ? 'Crawling' : 'Auditing'}, {progress}
          {limited && `. ${limited.announced}`}
        </p>

        <div className="flex items-center gap-2.5 mb-6">
          <Agent state="crawling" size={40} label="SEOmator agent, crawling" />
          <span className="agent-say">{sentence}</span>
        </div>
        <h1
          data-title={`${crawling ? 'Crawling' : run.phase === 'saving' ? 'Saving' : 'Auditing'} ${short}`}
          className="text-[32px] leading-[36px] lg:text-[40px] lg:leading-[44px] font-semibold tracking-[-0.02em] [overflow-wrap:anywhere]"
        >
          {crawling ? 'Crawling' : run.phase === 'saving' ? 'Saving' : 'Auditing'} {host}
        </h1>
        <div
          className="track mt-7"
          role="progressbar"
          aria-label={crawling ? 'Pages read' : unit === 'pages' ? 'Pages scored' : 'Categories complete'}
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={value}
          aria-valuetext={progress}
        >
          <span style={{ transform: `scaleX(${Math.min(1, value / total)})` }} />
        </div>
        <p className="mt-4 figure text-xs text-[var(--color-text-muted)]">
          {progress} · {formatDuration(timing.elapsedSeconds)} elapsed
          {timing.remainingSeconds !== null && ` · about ${formatDuration(timing.remainingSeconds)} left`}
        </p>
        {currentUrl && (
          <p className="mt-1 figure text-xs text-[var(--color-text-secondary)] truncate">{currentUrl}</p>
        )}

        {delay && (
          <div className="mt-8 pt-4 border-t border-[var(--color-border)] max-w-[72ch] text-[13px]">
            <div className="font-medium">{delay.pace}</div>
            <p className="mt-1 text-[var(--color-text-secondary)] [overflow-wrap:anywhere]">
              {delay.cost} On a site of your own you can start again from the first page without it.
            </p>
            <button type="button" className="btn mt-3" onClick={onRestartWithoutDelay}>
              Restart without the delay
            </button>
          </div>
        )}

        {multiPage && read !== null && (
          <section aria-labelledby="read-so-far" className="mt-8">
            <h2 id="read-so-far" className="mb-2 text-sm font-semibold">Read so far</h2>
            {/* No links: the lists are of a stored audit, and this one is not finished */}
            <Distribution label="Pages read so far, by status" unit={PAGES} parts={read} height={24} />
          </section>
        )}

        {found.length > 0 && (
          <section aria-labelledby="found-so-far" className="mt-8">
            <h2 id="found-so-far" className="text-sm font-semibold">Found so far</h2>
            <p className="mb-2 text-sm text-[var(--color-text-secondary)]">Not a ranking. The fix queue comes when the run ends.</p>
            <ul className="border border-[var(--color-border)] bg-[var(--color-bg-elevated)]">
              {found.map((problem, i) => (
                <Event key={`${problem.ruleId}-${problem.pageUrl}-${i}`} event={problem} page={multiPage && problem.pageUrl ? pageLabel(problem.pageUrl, severalHosts, { query: true }) : null} />
              ))}
            </ul>
          </section>
        )}

        {run.recentRules.length > 0 && (
          <div className="mt-6">
            <ClosedRows>
              <ClosedRow id="full-log" title="Full log" answer={run.recentRules.length === 1 ? 'the last check, whatever it found' : `the last ${run.recentRules.length} checks, whatever they found`}>
                <ul>
                  {[...run.recentRules].reverse().map((rule, i) => (
                    <Event key={i} event={rule} page={null} />
                  ))}
                </ul>
              </ClosedRow>
            </ClosedRows>
          </div>
        )}

        {/* In a crawl these would be the scores of its first page alone */}
        {!multiPage && (
          <div className="mt-8">
            <h2 className="mb-2 text-sm font-semibold">Categories</h2>
            <ul className="grid grid-cols-2 gap-x-6">
              {categories.map((id) => {
                const score = scores.get(id);
                const done = score !== undefined;
                return (
                  <li key={id} className="flex items-center gap-2 py-1 text-[13px]">
                    <span className="status">
                      <StatusShape status={done && score !== null ? 'pass' : 'not-measured'} />
                    </span>
                    <span style={{ color: done ? 'var(--color-text)' : 'var(--color-text-muted)' }}>
                      {CATEGORY_NAMES[id] ?? id}
                    </span>
                    {done && <span className="figure ml-auto text-[var(--color-text-muted)]">{score === null ? '–' : Math.round(score)}</span>}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>

      <aside aria-label="This run" className="py-10 lg:pl-8 border-t lg:border-t-0 lg:border-l border-[var(--color-border)] min-w-0">
        <h2 className="text-sm font-semibold">This run</h2>
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-[13px]">
          <dt className="text-[var(--color-text-muted)]">Site</dt>
          <dd className="figure text-right truncate">{host}</dd>
          <dt className="text-[var(--color-text-muted)]">Pages</dt>
          <dd className="figure text-right">{multiPage ? args?.maxPages ? `up to ${args.maxPages.toLocaleString('en-US')}` : 'no limit named' : '1'}</dd>
          <dt className="text-[var(--color-text-muted)]">Browser render</dt>
          <dd className="text-right">{args?.measureCwv ? 'On' : 'Off'}</dd>
          <dt className="text-[var(--color-text-muted)]">Categories</dt>
          <dd className="figure text-right">{args?.categories?.length ? args.categories.length : 'all 20'}</dd>
        </dl>
        <button type="button" className="btn mt-6" onClick={onStop}>
          Stop
        </button>
        <p className="mt-6 text-xs text-[var(--color-text-muted)]">
          You can leave this screen: the run goes on, and the bar at the top counts it. What to fix comes when it ends.
        </p>
      </aside>
    </div>
  );
}
