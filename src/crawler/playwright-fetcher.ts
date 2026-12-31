import { spawnSync, type ChildProcess } from 'node:child_process';
import { ASSET_KINDS } from '../site/asset-kinds.js';
import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import { existsSync } from 'node:fs';
import { chromium, type Browser, type BrowserContext, type Frame, type Page, type Request, type Response } from 'playwright';
import type { AssetInfo, CoreWebVitals, RenderDiagnostics, ResourceLedger } from '../types.js';
import { getUserAgent, MOBILE_USER_AGENT } from './user-agent.js';
import { AuditAbortedError, rethrowIfAborted, throwIfAborted } from '../shared/errors.js';
import { runProbes, MOBILE_RENDER_PROBES, RENDER_PROBES, type RenderProbe } from '../render/probes.js';
import { PHONE_LAYOUT_PROBES, PHONE_WIDTH_SETTLED } from '../render/phone-layout.js';
import { vitalsInitScript, VITALS_READ_SCRIPT } from '../render/vitals.js';
import { cssUsage, jsUsage, type CodeCoverage } from '../render/coverage.js';
import { assetRow, DiagnosticsLog, MAX_ASSETS, originOfFrame, type RefusalOf } from '../render/capture.js';
import { annotateAssets, attachNetworkLedger } from './network-ledger.js';
import { browserProxy, proxySettings } from '../net/proxy.js';
import { currentNetPolicy } from '../net/policy.js';
import { PrivateAddressError } from '../net/address.js';
import { GUARD_BYPASS, GUARDED_BROWSER_ARGS, guardsRenders, openRenderGuard, type RenderGuard } from '../net/render-guard.js';
import { currentReplay } from '../net/replay.js';
import { ReplayMissError } from '../net/replay-miss.js';
import { LoadTimeoutError, RenderCrashError, RenderTimeLimitError, renderLimitMs, settlesWithin, type PendingRequest } from '../render/time-limit.js';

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

/**
 * How long a render's tab gets to close. Chrome ends a tab whose script never
 * yields after about half a second; one still open after this will not close,
 * and its browser is retired (see `retireBrowser`).
 */
const TAB_CLOSE_TIMEOUT_MS = 5_000;

/** The same while recording a HAR, which the context writes as it closes */
const RECORDING_CLOSE_TIMEOUT_MS = 30_000;

/** The process behind each launched browser, for ending it if close() stalls */
const browserProcesses = new WeakMap<Browser, ChildProcess>();

/**
 * How long a retired browser gets to close: a tab in it already would not, so
 * a normal close is not expected.
 */
const RETIRED_CLOSE_TIMEOUT_MS = 1_000;

/** Renders running in each browser */
const activeRenders = new WeakMap<Browser, number>();

/** Browsers no new render uses, still open for the renders they have */
const retiredBrowsers = new Set<Browser>();

/** Browsers started with `GUARDED_BROWSER_ARGS`: the only ones a guarded render may use */
const guardedBrowsers = new WeakSet<Browser>();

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
    // Playwright answers Ctrl-C by closing the browser and ending the process
    // with 130, before `audit` can write its `aborted` document. Whoever
    // listens for the signal ends the run and closes the browser itself.
    const browser = await chromium.launch({ ...options, handleSIGINT: process.listenerCount('SIGINT') === 0 });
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
 * @param guarded - Start it for renders under the network guard
 *   (`net/render-guard.ts`), with what a page could send around a proxy
 *   turned off. Default: as the run's policy has it
 * @returns Promise that resolves to the Browser instance
 */
export async function initBrowser(guarded = guardsRenders(currentNetPolicy())): Promise<Browser> {
  if (!browserPromise) {
    // A failed launch must not be cached: the next audit in the same process
    // (a second dashboard run, say) would keep failing after the user has
    // installed the browser.
    browserPromise = launchBrowser(guarded).catch((error: unknown) => {
      browserPromise = null;
      throw error;
    });
  }
  return browserPromise;
}

async function launchBrowser(guarded: boolean): Promise<Browser> {
  const browser = await (async () => {
      const baseArgs = [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-accelerated-2d-canvas',
        '--disable-gpu',
        ...(guarded ? GUARDED_BROWSER_ARGS : []),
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
  if (guarded) guardedBrowsers.add(browser);
  return browser;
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
  // Never launched: nothing to close
  const current = await pending?.catch(() => null);
  const open = [...retiredBrowsers, ...(current ? [current] : [])];
  retiredBrowsers.clear();
  await Promise.all(open.map((browser) => endBrowser(browser, timeoutMs)));
}

/** Close one browser, ending its processes when close() has not returned within `timeoutMs` */
async function endBrowser(browser: Browser, timeoutMs: number): Promise<void> {
  // A close that fails has nothing left to wait for: the browser is gone
  if (!(await settlesWithin(browser.close(), timeoutMs))) endBrowserProcess(browserProcesses.get(browser));
}

/**
 * Stop giving a browser new renders: the next one launches another. The
 * renders it still has finish undisturbed, and the last of them ends it, with
 * whatever tab would not close (see `releaseBrowser`).
 */
async function retireBrowser(browser: Browser): Promise<void> {
  const pending = browserPromise;
  if (pending && (await pending.catch(() => null)) === browser) {
    retiredBrowsers.add(browser);
    if (browserPromise === pending) browserPromise = null;
  }
}

/** The browser for one render, counted until `releaseBrowser` */
async function acquireBrowser(guarded: boolean): Promise<Browser> {
  let browser = await initBrowser(guarded);
  // A browser that died takes its own renders with it, not the ones after.
  // Nor does a guarded render use one started without the guard's switches
  // (by a run under another policy in this process): WebRTC could reach
  // around the guard there
  if (!browser.isConnected() || (guarded && !guardedBrowsers.has(browser))) {
    await retireBrowser(browser);
    browser = await initBrowser(guarded);
  }
  activeRenders.set(browser, (activeRenders.get(browser) ?? 0) + 1);
  return browser;
}

async function releaseBrowser(browser: Browser): Promise<void> {
  const left = (activeRenders.get(browser) ?? 1) - 1;
  activeRenders.set(browser, left);
  if (left === 0 && retiredBrowsers.delete(browser)) await endBrowser(browser, RETIRED_CLOSE_TIMEOUT_MS);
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
  /** The address the browser was on when the DOM was read, after redirects and scripts. A custom `browserFetcher` may leave it out */
  finalUrl?: string;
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
  /**
   * Totals of every request the render made and the origins it reached.
   * Optional like `assets`: only a Chromium render with a DevTools session
   * reports them.
   */
  resourceLedger?: ResourceLedger;
  /** The phone-layout probes' results, on a render asked for `phoneLayout` */
  mobileProbes?: Record<string, unknown>;
  /** Render probe results by id; see `render/probes.ts` */
  probes?: Record<string, unknown>;
  /** How much of each script and stylesheet the load used */
  coverage?: CodeCoverage;
}

/**
 * Attach diagnostic listeners to a page before navigation.
 *
 * Must run before `page.goto`, since errors thrown during initial parse and
 * requests issued during load are only observable from that point on.
 *
 * @param page - The page about to be navigated
 * @param refusalOf - Why the render's guard opened no connection for a URL
 * @returns The collector that fills as the page loads, and the requests not answered yet
 */
function collectDiagnostics(page: Page, refusalOf?: RefusalOf): { log: DiagnosticsLog; pending: () => PendingRequest[] } {
  const log = new DiagnosticsLog(refusalOf);
  const orders = new WeakMap<Request, number>();
  const open = new Set<Request>();
  let count = 0;
  const frameOf = (request: Request): Frame | undefined => {
    try {
      return request.frame();
    } catch {
      return undefined; // A service worker's request belongs to no frame
    }
  };
  // The embedded frame whose document asked. A frame's own document is asked
  // for by what is around it, and one without an address (srcdoc) belongs to it
  const embeddedIn = (request: Request): string | undefined => {
    let frame = frameOf(request) ?? null;
    if (frame && request.resourceType() === 'document') frame = frame.parentFrame();
    for (; frame && frame !== page.mainFrame(); frame = frame.parentFrame()) {
      const origin = originOfFrame(frame.url());
      if (origin) return origin;
    }
    return undefined;
  };
  const facts = (request: Request) => ({
    url: request.url(),
    resourceType: request.resourceType(),
    method: request.method(),
    frameOrigin: embeddedIn(request),
    frame: frameOf(request),
    order: orders.get(request),
  });

  page.on('request', (request) => {
    orders.set(request, count++);
    open.add(request);
  });
  page.on('requestfinished', (request) => open.delete(request));
  page.on('framedetached', (frame) => log.frameRemoved(frame));

  page.on('pageerror', (error) => log.pageError(error.message));
  page.on('console', (message) => log.consoleMessage(message.type(), message.text(), message.location()));
  page.on('requestfailed', (request) => {
    open.delete(request);
    log.requestFailed(facts(request), request.failure()?.errorText);
  });
  page.on('response', (response) => log.response({ ...facts(response.request()), url: response.url() }, response.status()));

  return { log, pending: () => [...open].map((request) => ({ url: request.url(), resourceType: request.resourceType() })) };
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

  const hops = function* () {
    for (let hop = request.redirectedFrom(); hop; hop = hop.redirectedFrom()) {
      // A hop's own response event fired before the final one, so its status
      // is already recorded; 0 marks a hop whose response we never saw.
      yield { url: hop.url(), statusCode: statusByRequest.get(hop) ?? 0 };
    }
  };
  return assetRow(
    {
      url: response.url(),
      resourceType: request.resourceType(),
      statusCode: response.status(),
      headers: response.headers(),
    },
    request.url(),
    hops()
  );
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
 * @param onDropped - Called for each row past the cap, so a reader can say how many were left out
 * @returns The array that fills as responses arrive
 */
export function collectAssets(page: Page, onDropped?: (resourceType: string) => void): AssetInfo[] {
  const assets: AssetInfo[] = [];
  const statusByRequest = new Map<Request, number>();

  page.on('response', (response) => {
    const request = response.request();
    statusByRequest.set(request, response.status());

    if (request.resourceType() === 'document') return;
    if (request.redirectedTo()) return;
    if (assets.length >= MAX_ASSETS) {
      onDropped?.(request.resourceType());
      return;
    }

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
  /**
   * Probes to run after the metrics are read. Default: every desktop probe,
   * or for the mobile render those plus the phone-layout probes.
   */
  probes?: RenderProbe[];
  /**
   * After every other reading, lay the open page out again at a phone's width
   * and run the phone-layout probes on it (default false). Far cheaper than a
   * mobile render, and less than one: the page was loaded as a desktop, so a
   * site that serves phones other HTML, or measures the screen once as it
   * loads, is seen in its desktop version.
   */
  phoneLayout?: boolean;
  /** Collect JavaScript and CSS coverage (default true; never for the mobile render) */
  coverage?: boolean;
  /**
   * Longest the whole render may take, from opening the tab to the last
   * reading (`crawler.render_timeout_ms`, default 60 s; see `renderLimitMs`).
   * Over it the tab is closed and the call rejects with a
   * `RenderTimeLimitError`. Launching the browser is not counted.
   */
  timeLimitMs?: number;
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

/** One render's tab, filled in as it opens, and what the render is doing */
interface RenderTab {
  /** Reads after "while": what a stopped render was doing */
  step: string;
  /** Set once the render has asked for a context, which may not have opened yet */
  context?: Promise<BrowserContext>;
  page?: Page;
  onCrash?: () => void;
  /** The network policy in front of this render's browser; closed after its tab */
  guard?: RenderGuard | null;
}

/**
 * Fetch a page with full browser rendering and JavaScript execution.
 *
 * The render has one time limit for all of its steps, and its tab is closed
 * whether it finished or was stopped, so this settles within the limit plus
 * the few seconds a tab gets to close.
 *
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
  // Under replay (developer tooling, net/replay.ts) each render has a HAR:
  // recorded fresh in record mode, the only source of answers in playback
  const replay = currentReplay();
  const har = replay?.harFor(url, options.mobile === true);
  if (replay && har?.mode === 'playback' && !existsSync(har.path)) {
    replay.noteRenderMiss('GET', url);
    throw new ReplayMissError('GET', url, har.path);
  }
  const browser = await acquireBrowser(guardsRenders(currentNetPolicy()));

  const tab: RenderTab = { step: 'opening a tab' };
  const limitMs = renderLimitMs(options.timeLimitMs, timeout);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  // Leaving the render behind is the only way out of a page whose main thread
  // never yields: no call into it returns until its tab is closed
  const stopped = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new RenderTimeLimitError(limitMs, tab.step)), limitMs);
    tab.onCrash = () => reject(new RenderCrashError(tab.step));
    onAbort = () => reject(new AuditAbortedError());
    options.signal?.addEventListener('abort', onAbort, { once: true });
  });
  try {
    throwIfAborted(options.signal);
    return await Promise.race([renderInTab(browser, tab, url, timeout, options), stopped]);
  } catch (error) {
    rethrowIfAborted(error, options.signal);
    throw error;
  } finally {
    clearTimeout(timer);
    if (onAbort) options.signal?.removeEventListener('abort', onAbort);
    const recording = har?.mode === 'record';
    const closed = await closeTab(tab, recording ? RECORDING_CLOSE_TIMEOUT_MS : TAB_CLOSE_TIMEOUT_MS);
    tab.guard?.close();
    if (!closed) await retireBrowser(browser);
    await releaseBrowser(browser);
    // The context writes the HAR as it closes
    if (recording) replay?.settleRecordedHar(har.path);
  }
}

/** Close a render's tab; false when it did not close in time */
async function closeTab(tab: RenderTab, timeoutMs: number): Promise<boolean> {
  return settlesWithin(
    (async () => {
      await tab.page?.close().catch(() => {});
      await (await tab.context)?.close();
    })(),
    timeoutMs
  );
}

/** Open a tab, load the page and take every reading; `fetchPageWithPlaywright` bounds and closes it */
async function renderInTab(
  browser: Browser,
  tab: RenderTab,
  url: string,
  timeout: number,
  options: RenderOptions
): Promise<PlaywrightFetchResult> {
  const replay = currentReplay();
  const har = replay?.harFor(url, options.mobile === true);
  // A context, not a bare page, so the render identifies itself with the same
  // User-Agent as the HTTP crawler instead of the default headless Chrome one.
  // Under a blocking policy every connection of the browser is opened by the
  // guard, which asks the user's proxy itself when one is set
  const policy = currentNetPolicy();
  const guard = await openRenderGuard(policy);
  tab.guard = guard;
  const refusalOf: RefusalOf | undefined = guard ? (one) => guard.refusalOf(one) : undefined;
  const proxy = guard ? { server: guard.server, bypass: GUARD_BYPASS } : browserProxy(url, proxySettings(), policy);
  tab.context = browser.newContext({
    ...(proxy && { proxy }),
    ...(options.mobile ? { userAgent: MOBILE_USER_AGENT, ...MOBILE_CONTEXT } : { userAgent: getUserAgent() }),
    // A service worker could answer a request the HAR should have
    ...(har && { serviceWorkers: 'block' as const }),
    ...(har?.mode === 'record' && { recordHar: { path: har.path, content: 'embed' as const, mode: 'full' as const } }),
  });
  const context = await tab.context;
  if (har?.mode === 'playback') await context.routeFromHAR(har.path, { notFound: 'abort' });
  const page = await context.newPage();
  tab.page = page;
  page.on('crash', () => tab.onCrash?.());
  // A request the HAR has no answer for is aborted with ERR_FAILED; requests
  // cut off by closing the page end with ERR_ABORTED and are not misses
  if (har?.mode === 'playback') {
    page.on('requestfailed', (request) => {
      if (request.failure()?.errorText === 'net::ERR_FAILED') replay?.noteRenderMiss(request.method(), request.url());
    });
  }
  // Listeners must be attached before goto to see load-time errors.
  const { log, pending } = collectDiagnostics(page, refusalOf);
  // Where the page itself was last sent and did not arrive
  let lostNavigation: string | undefined;
  page.on('requestfailed', (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) lostNavigation = request.url();
  });
  // Same timing constraint: subresource responses fire during load.
  let droppedRows = 0;
  let droppedFiles = 0;
  const assets = collectAssets(page, (resourceType) => {
    droppedRows++;
    if (resourceType in ASSET_KINDS) droppedFiles++;
  });
  // And the byte counts and protocol of every request, from the browser's
  // network layer. Not for the mobile render, which only compares content.
  const networkLedger = options.mobile ? null : await attachNetworkLedger(page);
  // Likewise the metric collector: LCP, layout shifts and image loads happen
  // during load.
  await page.addInitScript({ content: vitalsInitScript() });
  // And coverage, which counts what the load runs. Not for the mobile render,
  // which only compares content.
  const coverageOn = options.coverage !== false && !options.mobile;
  if (coverageOn) {
    await Promise.all([
      page.coverage.startJSCoverage({ resetOnNavigation: false }),
      page.coverage.startCSSCoverage({ resetOnNavigation: false }),
    ]).catch(() => {});
  }

  tab.step = 'loading the page';
  const startTime = performance.now();

  // Navigate and wait for load
  const response = await page.goto(url, { waitUntil: 'load', timeout }).catch((error: unknown) => {
    // The page, or a redirect of it, is somewhere the policy does not go:
    // the same refusal the engine's own request for it ends with
    const refusal = guard?.refusalOf(lostNavigation ?? url);
    if (refusal?.kind === 'private-address') throw new PrivateAddressError(refusal.host, refusal.address);
    if (error instanceof Error && error.name === 'TimeoutError') throw new LoadTimeoutError(pending());
    throw error;
  });

  const loadTime = performance.now() - startTime;

  // Settle for late-arriving content before capturing the rendered DOM.
  // Racing network quiet against a fixed ceiling means a page that finishes
  // early is captured early, while one that never goes quiet (polling,
  // beacons, websockets) costs the same flat wait it always did.
  await page.waitForLoadState('networkidle', { timeout: SETTLE_TIMEOUT_MS }).catch(() => {});

  // Get HTML content after JS execution
  tab.step = 'reading the rendered HTML';
  const html = await page.content();
  const finalUrl = page.url();

  // INP has no value without an interaction, so produce one on request.
  if (options.simulateInteraction) {
    tab.step = 'interacting with the page';
    await performSyntheticInteraction(page);
  }

  // Measure Core Web Vitals
  tab.step = 'reading Core Web Vitals';
  const cwv = await measureCoreWebVitals(page);
  if (options.simulateInteraction) {
    if (cwv.inp === undefined) cwv.inpNotReported = true;
    else cwv.inpSynthetic = true;
  }

  // Probes run last, so their work cannot show up in the metrics
  tab.step = 'running the in-page checks';
  const probes = await runProbes(
    (script) => page.evaluate(script),
    options.probes ?? (options.mobile ? MOBILE_RENDER_PROBES : RENDER_PROBES)
  );
  tab.step = 'reading JavaScript and CSS coverage';
  const coverage = coverageOn ? await collectCoverage(page).catch(() => undefined) : undefined;
  // Responses still arrive until the page closes: the rows, the count of
  // rows past the cap and the ledger are read at the same moment
  const rows = assets.slice();
  const ledger = networkLedger?.result(rows.length, droppedRows, (one) => refusalOf?.(one)?.kind === 'private-address');
  if (ledger) annotateAssets(rows, ledger.byUrl);
  if (ledger && droppedFiles > 0) ledger.ledger.droppedFiles = droppedFiles;

  log.settle();
  let { diagnostics } = log;
  let mobileProbes: Record<string, unknown> | undefined;
  if (options.phoneLayout && !options.mobile) {
    // What the narrower layout loads or logs is not part of the render
    diagnostics = structuredClone(diagnostics);
    tab.step = "reading the page at a phone's width";
    mobileProbes = await readPhoneLayout(page).catch(() => undefined);
  }

  return {
    html,
    finalUrl,
    statusCode: response?.status() ?? 0,
    responseTime: Math.round(loadTime),
    cwv,
    diagnostics,
    assets: rows,
    ...(ledger && { resourceLedger: ledger.ledger }),
    probes,
    ...(mobileProbes && { mobileProbes }),
    ...(coverage && { coverage }),
  };
}

/** Give an open desktop tab the phone's screen, as DevTools' device toolbar does, and measure the layout */
async function readPhoneLayout(page: Page): Promise<Record<string, unknown>> {
  const { viewport, deviceScaleFactor } = MOBILE_CONTEXT;
  const session = await page.context().newCDPSession(page);
  await session.send('Emulation.setDeviceMetricsOverride', { ...viewport, deviceScaleFactor, mobile: true });
  await session.send('Emulation.setTouchEmulationEnabled', { enabled: true });
  // The top of the page, laid out at its new width, its closing menus closed
  await page.evaluate(PHONE_WIDTH_SETTLED);
  // A tab made narrower zooms out to fit what is wider than it. A phone that
  // opens the page does so only when its viewport names no initial scale.
  const scale = await page.evaluate<number | null>(
    `(() => {
      const last = [...document.querySelectorAll('meta[name="viewport" i]')].pop();
      const match = /(?:^|[,;\\s])initial-scale\\s*=\\s*([\\d.]+)/i.exec(last?.content ?? '');
      return match ? Number(match[1]) : null;
    })()`
  );
  if (scale !== null && scale >= 0.25 && scale <= 5) {
    await session.send('Emulation.setPageScaleFactor', { pageScaleFactor: scale });
    await page.evaluate('new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(() => done())); setTimeout(done, 500); })');
  }
  return runProbes((script) => page.evaluate(script), PHONE_LAYOUT_PROBES);
}

/** Per-resource usage from the coverage started before navigation */
async function collectCoverage(page: Page): Promise<CodeCoverage> {
  const pageUrl = page.url();
  const [js, css] = await Promise.all([page.coverage.stopJSCoverage(), page.coverage.stopCSSCoverage()]);
  return {
    js: js.filter((entry) => entry.source !== undefined).flatMap((entry) => jsUsage(entry.url, entry.source!, entry.functions, pageUrl)),
    css: css.filter((entry) => entry.text !== undefined).flatMap((entry) => cssUsage(entry.url, entry.text!, entry.ranges, pageUrl)),
  };
}

/**
 * Read what the collector installed before navigation saw (see
 * `render/vitals.ts`).
 *
 * Without the collector there is nothing to read and this returns an empty
 * result, which rules report as unmeasured rather than as a clean score.
 *
 * @param page - Playwright Page instance, already navigated and settled
 * @returns CoreWebVitals metrics
 */
export async function measureCoreWebVitals(page: Page): Promise<CoreWebVitals> {
  const metrics = (await page.evaluate(VITALS_READ_SCRIPT)) as CoreWebVitals | null;
  return metrics ?? {};
}

/**
 * Get the current browser instance (for advanced usage)
 * @returns Promise resolving to Browser instance, or null if not initialized
 */
export async function getBrowser(): Promise<Browser | null> {
  return browserPromise ? browserPromise : null;
}
