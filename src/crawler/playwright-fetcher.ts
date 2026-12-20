import { spawnSync, type ChildProcess } from 'node:child_process';
import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { chromium, type Browser, type Page, type Request, type Response } from 'playwright';
import type { AssetInfo, CoreWebVitals, FailedRequestInfo, RenderDiagnostics } from '../types.js';
import { getUserAgent, MOBILE_USER_AGENT } from './user-agent.js';
import { rethrowIfAborted, throwIfAborted } from '../errors.js';
import { runProbes, type RenderProbe } from '../render/probes.js';
import { unusedFromBlockCoverage, unusedFromCssRanges, type CodeCoverage } from '../render/coverage.js';

/**
 * Shape of a `web-vitals` report, narrowed to the fields we read.
 *
 * Declared here rather than imported: the library runs inside the page, so its
 * types are not otherwise in scope for the `page.evaluate` callbacks.
 */
interface WebVitalsMetric {
  name: string;
  value: number;
  attribution?: {
    /** LCP: selector of the element that produced the largest paint */
    element?: string;
    /** CLS: selector of the element behind the single largest shift */
    largestShiftTarget?: string;
  };
}

let browserPromise: Promise<Browser> | null = null;

/**
 * How long `closeBrowser` waits for `browser.close()` before ending the
 * browser itself. A normal close takes well under a second.
 *
 * The limit exists because Playwright's close waits until every pipe to the
 * browser has closed, and a system Chrome can start helpers (its crash
 * handler, its updater while an update is pending) that keep the stdout and
 * stderr pipes open after the browser has exited. Unbounded, the run never
 * finishes.
 */
const BROWSER_CLOSE_TIMEOUT_MS = 5_000;

/** The process behind each launched browser, for ending it if close() stalls */
const browserProcesses = new WeakMap<Browser, ChildProcess>();

/**
 * Launch a browser and keep hold of the process Playwright spawns for it.
 *
 * Playwright's API does not expose that process for a launched browser, so it
 * is taken from Node's `child_process` diagnostics channel, which reports each
 * child as it is created. The browser is the child started with
 * `--remote-debugging-pipe`, the transport Playwright uses for every launch.
 *
 * The channel reports every child of this process, so a program using this
 * library that launches its own browser at the same moment adds a second
 * match. Then neither is kept, since ending the wrong one would kill that
 * program's browser; a close that stalls is still bounded (see
 * `endBrowserProcess`).
 */
async function tryLaunch(options: Parameters<typeof chromium.launch>[0]): Promise<Browser> {
  const spawned: ChildProcess[] = [];
  const onSpawn = (message: unknown): void => {
    spawned.push((message as { process: ChildProcess }).process);
  };
  subscribe('child_process', onSpawn);
  try {
    const browser = await chromium.launch(options);
    const browsers = spawned.filter((spawn) => spawn.spawnargs.includes('--remote-debugging-pipe'));
    if (browsers.length === 1) browserProcesses.set(browser, browsers[0]!);
    return browser;
  } finally {
    unsubscribe('child_process', onSpawn);
  }
}

/**
 * Initialize the Chromium browser for Playwright operations
 * Uses Promise-based singleton pattern to prevent race conditions
 * Tries system Chrome first, then falls back to Playwright's bundled browser
 * @returns Promise that resolves to the Browser instance
 */
export async function initBrowser(): Promise<Browser> {
  if (!browserPromise) {
    // A failed launch must not be cached: the next audit in the same process
    // (a second dashboard run, say) would keep failing after the user has
    // installed the browser.
    browserPromise = launchBrowser().catch((error: unknown) => {
      browserPromise = null;
      throw error;
    });
  }
  return browserPromise;
}

async function launchBrowser(): Promise<Browser> {
  return (async () => {
      const baseArgs = [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-accelerated-2d-canvas',
        '--disable-gpu',
      ];

      // Try system Chrome first (no download needed)
      const channels = ['chrome', 'chromium', 'msedge'] as const;
      for (const channel of channels) {
        try {
          return await tryLaunch({
            channel,
            headless: true,
            args: baseArgs,
          });
        } catch {
          // Channel not available, try next
        }
      }

      // Fall back to Playwright's bundled Chromium
      return await tryLaunch({
        headless: true,
        args: baseArgs,
      });
    })();
}

/**
 * Close the browser instance.
 *
 * Tolerant by design: it runs from `finally` blocks, so a browser that never
 * launched or already died must not turn a cancellation into a second error.
 *
 * Bounded: when `browser.close()` has not returned within `timeoutMs`, the
 * browser is ended (see `endBrowserProcess`) and this returns.
 */
export async function closeBrowser(timeoutMs = BROWSER_CLOSE_TIMEOUT_MS): Promise<void> {
  const pending = browserPromise;
  browserPromise = null;
  if (!pending) return;
  let browser: Browser;
  try {
    browser = await pending;
  } catch {
    return; // Never launched
  }
  // A close that fails has nothing left to wait for: the browser is gone
  const closed = browser.close().then(
    () => true,
    () => true
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), timeoutMs);
  });
  const inTime = await Promise.race([closed, expired]);
  clearTimeout(timer);
  if (!inTime) endBrowserProcess(browserProcesses.get(browser));
}

/**
 * End a browser whose close() did not return in time.
 *
 * Kills the browser and the processes it started, if it is still running (see
 * `killBrowserTree`). Then destroys this process's ends of the browser's
 * pipes: a helper outside the browser's process tree can hold the other ends
 * for minutes, and while ours are open Playwright's close keeps waiting and the
 * Node process cannot exit. Once they are closed Playwright's close finishes
 * on its own, temporary profile clean-up included.
 *
 * Without the process (the diagnostics channel did not report it, or reported
 * two; see `tryLaunch`), the run still finishes; only the exit can be held up
 * until the helpers let go.
 */
function endBrowserProcess(child: ChildProcess | undefined): void {
  if (!child) return;
  // Not reaped yet, so the pid still belongs to this browser
  if (child.pid !== undefined && child.exitCode === null && child.signalCode === null) {
    killBrowserTree(child, child.pid);
  }
  for (const stream of child.stdio) stream?.destroy();
}

/**
 * Kill a browser together with its renderers and other child processes, as
 * Playwright's own forced close does.
 *
 * On POSIX Playwright starts the browser as the leader of its own process
 * group, so one signal to the group ends them all. Windows has no process
 * groups and a kill() ends the browser alone, leaving its children running
 * with the pipes they inherited, so `taskkill /T /F` ends the whole tree
 * there. If taskkill cannot be run, the browser is killed alone.
 */
function killBrowserTree(child: ChildProcess, pid: number): void {
  try {
    if (process.platform !== 'win32') {
      process.kill(-pid, 'SIGKILL');
      return;
    }
    const taskkill = spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
      timeout: 5_000,
    });
    if (taskkill.error) child.kill('SIGKILL');
  } catch {
    // Exited in the meantime
  }
}

/**
 * Result of fetching a page with Playwright
 */
export interface PlaywrightFetchResult {
  /** Raw HTML content after JS execution */
  html: string;
  /** HTTP status code */
  statusCode: number;
  /** Response time in milliseconds (until load event) */
  responseTime: number;
  /** Core Web Vitals metrics */
  cwv: CoreWebVitals;
  /**
   * Errors and failed requests observed during the render.
   *
   * Optional so a custom `browserFetcher` need not synthesise diagnostics it
   * cannot produce; absent means "not captured", which rules report as
   * unmeasured rather than as a clean result.
   */
  diagnostics?: RenderDiagnostics;
  /**
   * Per-subresource response data observed during the render.
   *
   * Optional for the same reason as `diagnostics`: a custom `browserFetcher`
   * (e.g. the Electron BrowserWindow fetcher) cannot produce it, and absent
   * means "not captured", which rules report as unmeasured.
   */
  assets?: AssetInfo[];
  /** Render probe results by id; see `render/probes.ts` */
  probes?: Record<string, unknown>;
  /** How much of each script and stylesheet the load used */
  coverage?: CodeCoverage;
}

/**
 * Caps on collected diagnostics.
 *
 * A page stuck in an error loop can emit thousands of identical console
 * messages; the rules only need enough to characterise the problem, and the
 * arrays travel into stored audits and reports.
 */
const MAX_PAGE_ERRORS = 25;
const MAX_CONSOLE_MESSAGES = 50;
const MAX_FAILED_REQUESTS = 50;
/**
 * Cap on recorded subresources, on the same reasoning as the diagnostic caps:
 * asset-heavy pages can fire thousands of responses and the array travels into
 * stored audits and reports.
 */
const MAX_ASSETS = 500;

/**
 * Response headers worth keeping per asset. Bounded to the cache, encoding,
 * length and content-type facts rules actually score on, so an asset-heavy
 * page does not drag its full header set into stored audits.
 */
const KEPT_ASSET_HEADERS = new Set([
  'cache-control',
  'content-encoding',
  'content-length',
  'content-type',
  'expires',
  'age',
  'etag',
]);

/**
 * Attach diagnostic listeners to a page before navigation.
 *
 * Must run before `page.goto`, since errors thrown during initial parse and
 * requests issued during load are only observable from that point on.
 *
 * @param page - The page about to be navigated
 * @returns The collector that fills as the page loads
 */
function collectDiagnostics(page: Page): RenderDiagnostics {
  const diagnostics: RenderDiagnostics = {
    pageErrors: [],
    consoleMessages: [],
    failedRequests: [],
  };

  /**
   * One broken resource surfaces on both listeners: a 404 script arrives as a
   * `response` with status 404 and then as a `requestfailed` with
   * `net::ERR_ABORTED`. Keyed by URL so it is reported once, and the HTTP
   * status wins because it says what actually happened.
   */
  const failuresByUrl = new Map<string, FailedRequestInfo>();
  const recordFailure = (info: FailedRequestInfo, authoritative: boolean): void => {
    const existing = failuresByUrl.get(info.url);
    if (existing && !authoritative) return;
    if (!existing && failuresByUrl.size >= MAX_FAILED_REQUESTS) return;
    failuresByUrl.set(info.url, existing && authoritative ? { ...existing, ...info } : info);
    diagnostics.failedRequests = Array.from(failuresByUrl.values());
  };

  page.on('pageerror', (error) => {
    if (diagnostics.pageErrors.length >= MAX_PAGE_ERRORS) return;
    diagnostics.pageErrors.push(error.message);
  });

  page.on('console', (message) => {
    const type = message.type();
    if (type !== 'error' && type !== 'warning') return;
    if (diagnostics.consoleMessages.length >= MAX_CONSOLE_MESSAGES) return;

    const location = message.location();
    diagnostics.consoleMessages.push({
      level: type,
      text: message.text().slice(0, 500),
      ...(location.url && { sourceUrl: location.url }),
      ...(location.lineNumber !== undefined && { line: location.lineNumber }),
    });
  });

  // Network-level failures: DNS, connection refused, blocked by the client.
  page.on('requestfailed', (request) => {
    recordFailure(
      {
        url: request.url(),
        resourceType: request.resourceType(),
        method: request.method(),
        failure: request.failure()?.errorText ?? 'Request failed',
      },
      false
    );
  });

  // Requests that completed with an error status. A 404 script is not a
  // `requestfailed` as far as the browser is concerned, but it is just as
  // broken for the page.
  page.on('response', (response) => {
    const status = response.status();
    if (status < 400) return;
    // The main document's own status is reported separately as statusCode.
    if (response.request().resourceType() === 'document') return;

    recordFailure(
      {
        url: response.url(),
        resourceType: response.request().resourceType(),
        method: response.request().method(),
        failure: `HTTP ${status}`,
        statusCode: status,
      },
      true
    );
  });

  return diagnostics;
}

/**
 * Build the AssetInfo for one completed response, walking its redirect chain.
 *
 * @param response - The final response for the request
 * @param statusByRequest - Statuses of redirect-hop responses seen earlier
 * @returns The asset record for the final response
 */
function buildAssetInfo(
  response: Response,
  statusByRequest: Map<Request, number>
): AssetInfo {
  const request = response.request();

  // Walk the chain backwards from the final request, unshifting so the
  // recorded chain reads in chronological order (first request first).
  const redirectChain: Array<{ url: string; statusCode: number }> = [];
  const seenUrls = new Set([request.url()]);
  let redirectLoop = false;
  let hop = request.redirectedFrom();
  while (hop) {
    if (seenUrls.has(hop.url())) {
      redirectLoop = true;
      break;
    }
    seenUrls.add(hop.url());
    redirectChain.unshift({
      url: hop.url(),
      // A hop's own response event fired before the final one, so its status
      // is already recorded; 0 marks a hop whose response we never saw.
      statusCode: statusByRequest.get(hop) ?? 0,
    });
    hop = hop.redirectedFrom();
  }

  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(response.headers())) {
    if (KEPT_ASSET_HEADERS.has(name)) headers[name] = value;
  }

  return {
    url: response.url(),
    resourceType: request.resourceType(),
    statusCode: response.status(),
    headers,
    redirectChain,
    redirectLoop,
  };
}

/**
 * Attach per-subresource response capture to a page before navigation.
 *
 * Records every subresource that receives a response — status, cache-relevant
 * headers, and the redirect chain that led to it. Skipped:
 * - the main document (`resourceType === 'document'`): it is the page itself,
 *   already reported via `statusCode` and `context.headers`;
 * - redirect hops (`request.redirectedTo()` non-null): a hop is not a separate
 *   asset, its status is folded into the final request's `redirectChain`.
 * Requests that never receive a response (network-level failures) are already
 * covered by `RenderDiagnostics.failedRequests`.
 *
 * Must run before `page.goto`, like the diagnostics collector.
 *
 * @param page - The page about to be navigated
 * @returns The array that fills as responses arrive
 */
export function collectAssets(page: Page): AssetInfo[] {
  const assets: AssetInfo[] = [];
  const statusByRequest = new Map<Request, number>();

  page.on('response', (response) => {
    const request = response.request();
    statusByRequest.set(request, response.status());

    if (request.resourceType() === 'document') return;
    if (request.redirectedTo()) return;
    if (assets.length >= MAX_ASSETS) return;

    assets.push(buildAssetInfo(response, statusByRequest));
  });

  return assets;
}

/** Options controlling how a page is rendered */
export interface RenderOptions {
  /**
   * Render at a mobile viewport with a mobile User-Agent instead of desktop.
   * Used for mobile-first parity: comparing what a phone sees against desktop.
   */
  mobile?: boolean;
  /**
   * Perform a synthetic scroll/click/keypress after load so INP can be
   * measured. Off by default: the value reflects an arbitrary element rather
   * than real usage, so it is reported only when explicitly requested.
   */
  simulateInteraction?: boolean;
  /** Cancels the render: the page is closed and the call rejects */
  signal?: AbortSignal;
  /** Probes to run after the metrics are read; default every registered probe */
  probes?: RenderProbe[];
  /** Collect JavaScript and CSS coverage (default true; never for the mobile render) */
  coverage?: boolean;
}

/**
 * Ceiling on the post-load settle. Pages that go network-quiet sooner are
 * captured sooner; this is the worst case, not the usual one.
 */
const SETTLE_TIMEOUT_MS = 1000;

/**
 * A representative modern phone. Chosen over playwright's device registry so
 * the emulation profile is explicit and does not shift with Playwright updates.
 */
const MOBILE_CONTEXT = {
  viewport: { width: 393, height: 852 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
} as const;

/**
 * Source of the `web-vitals` IIFE build, read once per process.
 *
 * The package's `exports` map blocks deep subpath resolution, so the file is
 * located relative to the resolved main entry (both live in `dist/`) rather
 * than by requiring the path directly.
 */
let webVitalsSource: string | null = null;

function getWebVitalsSource(): string {
  if (webVitalsSource === null) {
    const require = createRequire(import.meta.url);
    const distDir = dirname(require.resolve('web-vitals'));
    webVitalsSource = readFileSync(join(distDir, 'web-vitals.attribution.iife.js'), 'utf8');
  }
  return webVitalsSource;
}

/**
 * Install the `web-vitals` collectors before any page script runs.
 *
 * Must be called before `page.goto`: LCP, FCP and layout-shift entries are
 * emitted during the initial load, and a subscriber attached afterwards sees
 * only what the buffer still holds.
 *
 * `reportAllChanges` makes every candidate value arrive as it happens, so the
 * latest reading is always available without waiting for the page-hide that
 * normally finalises LCP, CLS and INP.
 *
 * @param page - The page about to be navigated
 */
async function injectWebVitals(page: Page): Promise<void> {
  // The IIFE declares `webVitals` with `var`; re-exporting it explicitly keeps
  // it reachable regardless of how the runner scopes an init script.
  await page.addInitScript({
    content: `${getWebVitalsSource()}\n;globalThis.__webVitals = webVitals;`,
  });

  await page.addInitScript(() => {
    const wv = (globalThis as unknown as { __webVitals?: Record<string, unknown> }).__webVitals;
    if (!wv) return;

    const collected: Record<string, WebVitalsMetric> = {};
    (window as unknown as { __cwv: Record<string, WebVitalsMetric> }).__cwv = collected;

    const record = (metric: WebVitalsMetric): void => {
      collected[metric.name.toLowerCase()] = metric;
    };
    const options = { reportAllChanges: true };
    const subscribe = wv as Record<string, (cb: (m: WebVitalsMetric) => void, o: unknown) => void>;
    for (const name of ['onLCP', 'onCLS', 'onINP', 'onFCP', 'onTTFB']) {
      try {
        subscribe[name]?.(record, options);
      } catch {
        // A metric unsupported by this browser simply goes unreported.
      }
    }

    // Long tasks feed TBT, which web-vitals does not cover.
    const longTasks: { start: number; duration: number }[] = [];
    (window as unknown as { __longTasks: typeof longTasks }).__longTasks = longTasks;
    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          longTasks.push({ start: entry.startTime, duration: entry.duration });
        }
      }).observe({ type: 'longtask', buffered: true });
    } catch {
      // No longtask support; TBT goes unreported.
    }
  });
}

/**
 * Drive one synthetic interaction so INP has something to measure.
 *
 * INP only exists once a real interaction has happened, so an untouched crawl
 * never produces one. The resulting number reflects whichever element the
 * crawler happened to hit, not real usage, which is why it is opt-in and
 * flagged as synthetic in the result.
 *
 * @param page - The loaded page to interact with
 */
async function performSyntheticInteraction(page: Page): Promise<void> {
  // Suppress navigation and form submission before clicking: following a link
  // would tear down the very document being measured. Capture-phase
  // preventDefault leaves the site's own handlers running, so their cost is
  // still what INP records.
  await page.evaluate(() => {
    document.addEventListener('click', (event) => event.preventDefault(), true);
    document.addEventListener('submit', (event) => event.preventDefault(), true);
    window.scrollBy(0, 600);
  });

  const target = page
    .locator('a[href], button, [role="button"], input:not([type="hidden"]), select, textarea')
    .first();
  // Check for a match before clicking: on a page with nothing interactive,
  // waiting out the click timeout costs seconds per page for nothing.
  if ((await target.count()) > 0) {
    try {
      await target.click({ timeout: 1500 });
    } catch {
      // Present but obscured or detached — the keypress below still counts.
    }
  }
  await page.keyboard.press('Tab');

  // INP is only reported once the interaction reaches the next paint.
  await page.waitForTimeout(500);
}

/**
 * Fetch a page with full browser rendering and JavaScript execution
 * @param url - URL to fetch
 * @param timeout - Navigation timeout in milliseconds (default: 30000)
 * @param options - Render options (e.g. mobile viewport)
 * @returns PlaywrightFetchResult with html, statusCode, responseTime, cwv
 */
export async function fetchPageWithPlaywright(
  url: string,
  timeout = 30000,
  options: RenderOptions = {}
): Promise<PlaywrightFetchResult> {
  throwIfAborted(options.signal);
  const browser = await initBrowser();
  throwIfAborted(options.signal);
  // A context, not a bare page, so the render identifies itself with the same
  // User-Agent as the HTTP crawler instead of the default headless Chrome one.
  const context = await browser.newContext(
    options.mobile
      ? { userAgent: MOBILE_USER_AGENT, ...MOBILE_CONTEXT }
      : { userAgent: getUserAgent() }
  );
  const page = await context.newPage();
  // Closing the page is what makes a pending goto/evaluate reject, so a
  // cancelled run stops mid-render instead of after the timeout.
  const onAbort = (): void => {
    page.close().catch(() => {});
  };
  options.signal?.addEventListener('abort', onAbort, { once: true });
  // Listeners must be attached before goto to see load-time errors.
  const diagnostics = collectDiagnostics(page);
  // Same timing constraint: subresource responses fire during load.
  const assets = collectAssets(page);
  // Likewise the metric collectors: LCP and layout shifts happen during load.
  await injectWebVitals(page);
  // And coverage, which counts what the load runs. Not for the mobile render,
  // which only compares content.
  const coverageOn = options.coverage !== false && !options.mobile;
  if (coverageOn) {
    await Promise.all([
      page.coverage.startJSCoverage({ resetOnNavigation: false }),
      page.coverage.startCSSCoverage({ resetOnNavigation: false }),
    ]).catch(() => {});
  }

  try {
    const startTime = performance.now();

    // Navigate and wait for load
    const response = await page.goto(url, {
      waitUntil: 'load',
      timeout,
    });

    const loadTime = performance.now() - startTime;

    // Settle for late-arriving content before capturing the rendered DOM.
    // Racing network quiet against a fixed ceiling means a page that finishes
    // early is captured early, while one that never goes quiet (polling,
    // beacons, websockets) costs the same flat wait it always did.
    await page.waitForLoadState('networkidle', { timeout: SETTLE_TIMEOUT_MS }).catch(() => {});

    // Get HTML content after JS execution
    const html = await page.content();

    // INP has no value without an interaction, so produce one on request.
    if (options.simulateInteraction) {
      await performSyntheticInteraction(page);
    }

    // Measure Core Web Vitals
    const cwv = await measureCoreWebVitals(page);
    if (options.simulateInteraction && cwv.inp !== undefined) {
      cwv.inpSynthetic = true;
    }

    // Probes run last, so their work cannot show up in the metrics
    const probes = await runProbes((script) => page.evaluate(script), options.probes);
    const coverage = coverageOn ? await collectCoverage(page).catch(() => undefined) : undefined;

    return {
      html,
      statusCode: response?.status() ?? 0,
      responseTime: Math.round(loadTime),
      cwv,
      diagnostics,
      assets,
      probes,
      ...(coverage && { coverage }),
    };
  } catch (error) {
    rethrowIfAborted(error, options.signal);
    throw error;
  } finally {
    options.signal?.removeEventListener('abort', onAbort);
    await page.close().catch(() => {});
    await context.close().catch(() => {});
  }
}

/**
 * Per-resource usage from the coverage started before navigation. Inline
 * scripts and styles (reported under the page's own URL) are left out: the
 * rules are about files the browser downloads.
 */
async function collectCoverage(page: Page): Promise<CodeCoverage> {
  const pageUrl = page.url();
  const [js, css] = await Promise.all([page.coverage.stopJSCoverage(), page.coverage.stopCSSCoverage()]);
  return {
    js: js
      .filter((entry) => entry.url && entry.url !== pageUrl && entry.source !== undefined)
      .map((entry) => ({ url: entry.url, totalBytes: entry.source!.length, unusedBytes: unusedFromBlockCoverage(entry.functions) })),
    css: css
      .filter((entry) => entry.url && entry.url !== pageUrl && entry.text !== undefined)
      .map((entry) => ({ url: entry.url, totalBytes: entry.text!.length, unusedBytes: unusedFromCssRanges(entry.text!, entry.ranges) })),
  };
}

/**
 * Read the metrics collected by the injected `web-vitals` subscribers.
 *
 * Requires {@link injectWebVitals} to have run before navigation; without it
 * there is nothing to read and this returns an empty result, which rules report
 * as unmeasured rather than as a clean score.
 *
 * @param page - Playwright Page instance, already navigated and settled
 * @returns CoreWebVitals metrics
 */
export async function measureCoreWebVitals(page: Page): Promise<CoreWebVitals> {
  return page.evaluate(() => {
    const collected = (window as unknown as { __cwv?: Record<string, WebVitalsMetric> }).__cwv;
    if (!collected) return {};

    const metrics: CoreWebVitals = {};
    const round = (value: number): number => Math.round(value);

    if (collected.lcp) {
      metrics.lcp = round(collected.lcp.value);
      const element = collected.lcp.attribution?.element;
      if (element) metrics.lcpElement = element;
    }
    if (collected.fcp) metrics.fcp = round(collected.fcp.value);
    if (collected.ttfb) metrics.ttfb = round(collected.ttfb.value);
    if (collected.cls) {
      // A CLS of 0 is a real, good result — do not treat it as missing.
      metrics.cls = Math.round(collected.cls.value * 1000) / 1000;
      const target = collected.cls.attribution?.largestShiftTarget;
      if (target) metrics.clsLargestShiftTarget = target;
    }
    if (collected.inp) metrics.inp = round(collected.inp.value);

    // TBT: long-task time beyond the 50ms budget, counted after FCP. Lighthouse
    // bounds the window at TTI; we have no TTI, so this is the FCP-onward sum —
    // close on typical pages, an overestimate on ones busy long after load.
    const longTasks =
      (window as unknown as { __longTasks?: { start: number; duration: number }[] }).__longTasks;
    if (longTasks && metrics.fcp !== undefined) {
      const fcp = metrics.fcp;
      const blocking = longTasks
        .filter((task) => task.start + task.duration > fcp)
        .reduce((total, task) => total + Math.max(0, task.duration - 50), 0);
      metrics.tbt = round(blocking);
    }

    return metrics;
  });
}


/**
 * Get the current browser instance (for advanced usage)
 * @returns Promise resolving to Browser instance, or null if not initialized
 */
export async function getBrowser(): Promise<Browser | null> {
  return browserPromise ? browserPromise : null;
}
