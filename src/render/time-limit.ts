/**
 * The time limit on one page's render, and what a render that did not finish
 * is reported as.
 *
 * Playwright bounds opening a page (its navigation timeout) and nothing after
 * it: reading the DOM, the vitals and the coverage all wait on the page's main
 * thread, so one script in an endless loop held a whole crawl for good.
 */

import { stripUserinfo } from '../crawler/url-filter.js';
import { findPrivateAddressError } from '../net/address.js';
import type { AuditContext, AuditCoverage, RenderProblem } from '../types.js';

export type { RenderProblem } from '../types.js';

/** Longest one page's render may take (`crawler.render_timeout_ms`) */
export const DEFAULT_RENDER_TIMEOUT_MS = 60_000;

/**
 * What the limit always leaves after the navigation timeout. A page that
 * loads just inside that timeout still has to be measured, so a limit at or
 * under it would cut off pages that did nothing wrong.
 */
export const MIN_AFTER_LOAD_MS = 10_000;

/** The limit in force: the configured one, never under the navigation timeout plus ten seconds */
export function renderLimitMs(configuredMs: number | undefined, navigationTimeoutMs: number): number {
  return Math.max(configuredMs ?? DEFAULT_RENDER_TIMEOUT_MS, navigationTimeoutMs + MIN_AFTER_LOAD_MS);
}

/** The render went over its time limit and was stopped */
export class RenderTimeLimitError extends Error {
  constructor(
    readonly limitMs: number,
    /** What it was doing, such as "reading the rendered HTML" */
    readonly step: string
  ) {
    super(`The browser render was stopped at its ${seconds(limitMs)} limit while ${step}`);
    this.name = 'RenderTimeLimitError';
  }
}

/** The page's tab crashed; calls already waiting on it would never return */
export class RenderCrashError extends Error {
  constructor(readonly step: string) {
    super(`The browser tab crashed while ${step}`);
    this.name = 'RenderCrashError';
  }
}

/** A request the browser was still waiting for */
export interface PendingRequest {
  url: string;
  resourceType: string;
}

/**
 * The page did not fire its load event in time. Named as Playwright names its
 * own timeout, with what the page was still waiting for.
 */
export class LoadTimeoutError extends Error {
  constructor(readonly pending: PendingRequest[]) {
    super('The page did not finish loading in time');
    this.name = 'TimeoutError';
  }
}

/** Requests a page's load event does not wait for: data its scripts ask for, and what it sends */
const NOT_WAITED_FOR = new Set(['fetch', 'xhr', 'ping', 'eventsource', 'websocket', 'preflight', 'manifest', 'cspviolationreport']);
/** Pending requests named, and the characters of each URL shown */
const PENDING_NAMED = 3;
const PENDING_URL_CHARS = 120;

/** `; still waiting for script https://…`, or nothing when nothing the page waits for was pending */
function stillWaitingFor(pending: PendingRequest[]): string {
  const holding = pending.filter(({ url, resourceType }) => /^https?:/i.test(url) && !NOT_WAITED_FOR.has(resourceType));
  if (holding.length === 0) return '';
  const named = holding.slice(0, PENDING_NAMED).map(({ url, resourceType }) => {
    const shown = stripUserinfo(url);
    return `${resourceType} ${shown.length > PENDING_URL_CHARS ? `${shown.slice(0, PENDING_URL_CHARS)}…` : shown}`;
  });
  const more = holding.length - named.length;
  return `; still waiting for ${named.join(', ')}${more > 0 ? ` and ${more} more` : ''}`;
}

function seconds(ms: number): string {
  return `${Number((ms / 1000).toFixed(1))} s`;
}

/** Said on every render check when this machine has no browser to render with */
export const NO_BROWSER_MESSAGE =
  'No browser could start: install Chrome, Chromium or Edge, or run `npx playwright install chromium`';

/** Whether an error is the browser not starting, rather than a page not rendering */
export function isBrowserLaunchError(error: unknown): boolean {
  const text = error instanceof Error ? error.message : String(error);
  return /Executable doesn't exist|browserType\.launch|playwright install|Failed to launch/i.test(text);
}

/**
 * Describe a failed render for the rules that needed it.
 *
 * @param error - What the render threw
 * @param navigationTimeoutMs - The navigation timeout it ran with
 */
export function renderProblem(error: unknown, navigationTimeoutMs: number): RenderProblem {
  if (error instanceof RenderTimeLimitError) return { kind: 'time-limit', message: error.message };
  if (error instanceof RenderCrashError) return { kind: 'failed', message: error.message };
  if (isBrowserLaunchError(error)) return { kind: 'failed', message: NO_BROWSER_MESSAGE };
  // The page sent the browser somewhere the run's network policy does not go
  const refused = findPrivateAddressError(error);
  if (refused) return { kind: 'failed', message: `The browser render stopped: ${refused.message}` };
  if (error instanceof Error && error.name === 'TimeoutError') {
    return { kind: 'load-timeout', message: `The page did not finish loading in the browser within ${seconds(navigationTimeoutMs)}${error instanceof LoadTimeoutError ? stillWaitingFor(error.pending) : ''}` };
  }
  return { kind: 'failed', message: 'The browser render failed for this page' };
}

/** Most pages `coverage.notRenderedSample` names */
const NOT_RENDERED_SAMPLE = 50;

/** The coverage fields for pages whose render did not finish, in page order; empty when every one did */
export function renderCoverage(
  contexts: AuditContext[]
): Pick<AuditCoverage, 'notRendered' | 'renderTimeLimited' | 'notRenderedSample'> {
  const rows = contexts.flatMap((context) => {
    const { renderProblem: desktop, mobileRenderProblem: mobile } = context;
    if (desktop) return [{ url: stripUserinfo(context.url), problem: desktop.message, kind: desktop.kind }];
    if (mobile) return [{ url: stripUserinfo(context.url), problem: `Mobile render: ${mobile.message}`, kind: mobile.kind }];
    return [];
  });
  if (rows.length === 0) return {};
  return {
    notRendered: rows.length,
    renderTimeLimited: rows.filter((row) => row.kind === 'time-limit').length,
    notRenderedSample: rows.slice(0, NOT_RENDERED_SAMPLE).map(({ url, problem }) => ({ url, problem })),
  };
}

/** Whether `work` settled, either way, within `ms` */
export async function settlesWithin(work: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), ms);
  });
  try {
    return await Promise.race([
      work.then(
        () => true,
        () => true
      ),
      expired,
    ]);
  } finally {
    clearTimeout(timer);
  }
}
