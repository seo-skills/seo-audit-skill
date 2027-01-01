/**
 * Electron BrowserWindow-based page fetcher.
 *
 * Replaces Playwright inside the Electron app so we don't need an
 * external Chromium binary (which macOS Gatekeeper blocks inside .app bundles).
 * Returns the same PlaywrightFetchResult interface so the Auditor is agnostic.
 */

import { BrowserWindow, session } from 'electron';
import type { PlaywrightFetchResult, RenderOptions } from '@core/crawler/playwright-fetcher.js';
import { getUserAgent } from '@core/crawler/user-agent.js';
import { runProbes } from '@core/render/probes.js';
import { browserBypass, proxySettings } from '@core/net/proxy.js';
import { currentNetPolicy } from '@core/net/policy.js';
import { PrivateAddressError } from '@core/net/address.js';
import { GUARD_BYPASS, openRenderGuard, type RenderGuard } from '@core/net/render-guard.js';
import { LoadTimeoutError, renderLimitMs } from '@core/render/time-limit.js';
import { vitalsInitScript, VITALS_READ_SCRIPT } from '@core/render/vitals.js';
import type { CoreWebVitals } from '@core/types.js';
import { boundedRender, loadWithin, type RenderProgress } from './bounded-render.js';
import { installCollector } from './install-collector.js';
import { captureRender } from './render-capture.js';
import { readPhoneLayout } from './phone-layout.js';

/** Numbers the render sessions: two renders can start in the same millisecond */
let renders = 0;

/**
 * Fetch a page using a hidden Electron BrowserWindow.
 * Captures what the CLI's render does: rendered HTML, HTTP status code, response
 * time, Core Web Vitals, script errors, requests and code use.
 *
 * The render has the CLI's time limit over all of its steps
 * (`render/time-limit.ts`), and its window is closed whether it finished, was
 * stopped at the limit or was cancelled.
 *
 * @param url - URL to fetch
 * @param timeout - Navigation timeout in milliseconds
 * @param options - `timeLimitMs`, `signal` and `phoneLayout`; this engine has no
 *   mobile render and drives no interaction (`DESKTOP_CAPABILITIES`)
 */
export async function fetchPageWithBrowserWindow(
  url: string,
  timeout = 30000,
  options: RenderOptions = {},
): Promise<PlaywrightFetchResult> {
  let win: BrowserWindow | undefined;
  // The run's network policy in front of the window (`net/render-guard.ts`):
  // null when the policy blocks nothing
  const guard = await openRenderGuard(currentNetPolicy());
  return boundedRender(
    (progress) => {
      win = openRenderWindow(guard !== null);
      return renderInWindow(win, guard, progress, url, timeout, options.phoneLayout === true);
    },
    {
      limitMs: renderLimitMs(options.timeLimitMs, timeout),
      ...(options.signal && { signal: options.signal }),
      close: (finished) => {
        closeRenderWindow(win, finished);
        guard?.close();
      },
    },
  );
}

/** A hidden window with a session of its own, which can show the user nothing */
function openRenderWindow(guarded: boolean): BrowserWindow {
  // Dedicated session so interceptors don't affect the main window
  const ses = session.fromPartition(`cwv-fetch-${Date.now()}-${renders++}`);
  // A page being audited must not reach the person running the audit: no save
  // dialog for a download, no permission it did not have in a browser
  ses.on('will-download', (event) => event.preventDefault());
  ses.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));

  const win = new BrowserWindow({
    show: false,
    width: 1280,
    height: 720,
    webPreferences: {
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
      session: ses,
      // alert() and confirm() would open over the app and wait for an answer
      disableDialogs: true,
      // A hidden window is throttled like a background tab; probes and
      // timers would run slower than in Playwright
      backgroundThrottling: false,
    },
  });
  // The crawler's identity, as in the CLI's render: a site that answers by
  // User-Agent must give the render the page the HTTP fetch got
  win.webContents.setUserAgent(getUserAgent());
  win.webContents.setAudioMuted(true);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  // WebRTC sends UDP to any address a page names, around every proxy and so
  // around the render's guard: only what a proxy carries
  if (guarded) win.webContents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
  return win;
}

/** Close a render's window, ending its process first when the page may be stuck in a script */
function closeRenderWindow(win: BrowserWindow | undefined, finished: boolean): void {
  if (!win || win.isDestroyed()) return;
  // The session, and so the process, belongs to this window alone
  if (!finished && !win.webContents.isCrashed()) win.webContents.forcefullyCrashRenderer();
  win.destroy();
}

/** Load the page and take every reading; `fetchPageWithBrowserWindow` bounds and closes it */
async function renderInWindow(
  win: BrowserWindow,
  guard: RenderGuard | null,
  progress: RenderProgress,
  url: string,
  timeout: number,
  phoneLayout: boolean,
): Promise<PlaywrightFetchResult> {
  win.webContents.on('render-process-gone', () => progress.crashed());

  // Capture the status code from the main-frame navigation response
  let statusCode = 0;
  win.webContents.session.webRequest.onHeadersReceived(
    { urls: ['*://*/*'] },
    (details, callback) => {
      // Only capture the top-level navigation, not sub-resources
      if (details.resourceType === 'mainFrame') {
        statusCode = details.statusCode;
      }
      callback({});
    },
  );

  // Under a blocking policy every connection of the window is opened by the
  // guard, which asks the user's proxy itself when one is set, with its
  // password. Otherwise the proxy the audit's own requests use, when the
  // environment names one, or the system's, as before; Electron asks the app
  // for a proxy password through an event this window does not answer.
  const proxies = proxySettings();
  if (guard) {
    await win.webContents.session.setProxy({ proxyRules: guard.server, proxyBypassRules: GUARD_BYPASS });
  } else if (proxies) {
    const rules = [proxies.http && `http=${proxies.http.protocol}//${proxies.http.host}`, proxies.https && `https=${proxies.https.protocol}//${proxies.https.host}`];
    await win.webContents.session.setProxy({
      proxyRules: rules.filter(Boolean).join(';'),
      proxyBypassRules: browserBypass(proxies, currentNetPolicy()).join(','),
    });
  }

  // A new window has no renderer until its first navigation. Setting
  // emulation on a window with no renderer crashes Electron 40's main
  // process, and the collector's Page.enable is never answered. A blank
  // page gives the window one before either.
  await win.loadURL('about:blank');
  // The layout Playwright renders: 1280x720 at a pixel ratio of 1, whatever
  // the display, so axe and the image-size probe see the same boxes
  win.webContents.enableDeviceEmulation({
    screenPosition: 'desktop',
    screenSize: { width: 1280, height: 720 },
    viewPosition: { x: 0, y: 0 },
    viewSize: { width: 1280, height: 720 },
    deviceScaleFactor: 1,
    scale: 1,
  });

  // The shared collector, before the page's own scripts: LCP, layout
  // shifts and image loads happen during the load
  const collector = await installCollector(win.webContents.debugger, vitalsInitScript);

  // Script errors, requests and code use, which also begin with the load
  const capture = await captureRender(win.webContents.debugger, undefined, guard ? (one) => guard.refusalOf(one) : undefined);
  // Where the page itself was last sent and did not arrive
  let lostNavigation: string | undefined;
  win.webContents.on('did-fail-load', (_event, _code, _description, failedUrl, isMainFrame) => {
    if (isMainFrame) lostNavigation = failedUrl;
  });

  progress.step = 'loading the page';
  const startTime = performance.now();

  // Navigate to the URL
  await loadWithin(win.loadURL(url), timeout).catch((error: unknown) => {
    // The page, or a redirect of it, is somewhere the policy does not go:
    // the same refusal the engine's own request for it ends with
    const refusal = guard?.refusalOf(lostNavigation ?? url);
    if (refusal?.kind === 'private-address') throw new PrivateAddressError(refusal.host, refusal.address);
    if (capture && error instanceof Error && error.name === 'TimeoutError') throw new LoadTimeoutError(capture.pending());
    throw error;
  });

  const loadTime = performance.now() - startTime;

  // Wait for dynamic content (mirrors Playwright fetcher's 1s wait)
  await new Promise((resolve) => setTimeout(resolve, 1000));

  // Get rendered HTML
  progress.step = 'reading the rendered HTML';
  const html = await win.webContents.executeJavaScript(
    'document.documentElement.outerHTML',
  );
  const finalUrl = win.webContents.getURL();

  // Measure Core Web Vitals: from the collector, or as before without it
  progress.step = 'reading Core Web Vitals';
  const collected = collector ? await readCollector(win) : null;
  const cwv = collected ?? (await measureCwvInWindow(win));

  // The same probe scripts the CLI runs through Playwright
  progress.step = 'running the in-page checks';
  const evaluate = (script: string): Promise<unknown> => win.webContents.executeJavaScript(script);
  const probes = await runProbes(evaluate);

  // Before the phone's screen: what the narrower layout loads or logs is not
  // part of the render
  progress.step = 'reading JavaScript and CSS coverage';
  const captured = await capture?.result(win.webContents.getURL());

  let mobileProbes: Record<string, unknown> | undefined;
  if (phoneLayout) {
    progress.step = "reading the page at a phone's width";
    // Without it the page keeps its other readings
    mobileProbes = await readPhoneLayout(win.webContents.debugger, evaluate).catch(() => undefined);
  }

  return {
    html,
    finalUrl,
    statusCode,
    responseTime: Math.round(loadTime),
    cwv,
    probes,
    ...captured,
    ...(mobileProbes && { mobileProbes }),
  };
}

/** What the collector saw, or null when it is not in the page */
async function readCollector(win: BrowserWindow): Promise<CoreWebVitals | null> {
  try {
    return ((await win.webContents.executeJavaScript(VITALS_READ_SCRIPT)) as CoreWebVitals | null) ?? null;
  } catch {
    return null;
  }
}

/**
 * Measure Core Web Vitals via executeJavaScript, without the collector:
 * LCP, CLS, FCP and TTFB from buffered performance entries. The fallback
 * when the collector could not be installed.
 */
async function measureCwvInWindow(win: BrowserWindow): Promise<CoreWebVitals> {
  return win.webContents.executeJavaScript(`
    new Promise((resolve) => {
      const metrics = {};

      // TTFB from Navigation Timing API
      const navEntry = performance.getEntriesByType('navigation')[0];
      if (navEntry) {
        metrics.ttfb = Math.round(navEntry.responseStart - navEntry.requestStart);
      }

      // FCP from Paint Timing API
      const paintEntries = performance.getEntriesByType('paint');
      for (const entry of paintEntries) {
        if (entry.name === 'first-contentful-paint') {
          metrics.fcp = Math.round(entry.startTime);
        }
      }

      // LCP via PerformanceObserver
      let lcpValue;
      let lcpObserver;
      try {
        lcpObserver = new PerformanceObserver((list) => {
          const entries = list.getEntries();
          const last = entries[entries.length - 1];
          if (last) lcpValue = Math.round(last.startTime);
        });
        lcpObserver.observe({ type: 'largest-contentful-paint', buffered: true });
      } catch {}

      // CLS via PerformanceObserver
      let clsValue = 0;
      let clsObserver;
      try {
        clsObserver = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            if (!entry.hadRecentInput) clsValue += entry.value;
          }
        });
        clsObserver.observe({ type: 'layout-shift', buffered: true });
      } catch {}

      setTimeout(() => {
        if (lcpObserver) lcpObserver.disconnect();
        if (clsObserver) clsObserver.disconnect();

        if (lcpValue !== undefined) metrics.lcp = lcpValue;
        metrics.cls = Math.round(clsValue * 1000) / 1000;

        resolve(metrics);
      }, 1000);
    })
  `);
}
