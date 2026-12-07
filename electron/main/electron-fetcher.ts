/**
 * Electron BrowserWindow-based page fetcher.
 *
 * Replaces Playwright inside the Electron app so we don't need an
 * external Chromium binary (which macOS Gatekeeper blocks inside .app bundles).
 * Returns the same PlaywrightFetchResult interface so the Auditor is agnostic.
 */

import { BrowserWindow, session } from 'electron';
import type { PlaywrightFetchResult } from '@core/crawler/index.js';
import { runProbes } from '@core/render/probes.js';
import { vitalsInitScript, VITALS_READ_SCRIPT } from '@core/render/vitals.js';
import type { CoreWebVitals } from '@core/types.js';

/**
 * Fetch a page using a hidden Electron BrowserWindow.
 * Captures rendered HTML, HTTP status code, response time, and Core Web Vitals.
 */
export async function fetchPageWithBrowserWindow(
  url: string,
  timeout = 30000,
): Promise<PlaywrightFetchResult> {
  // Dedicated session so interceptors don't affect the main window
  const ses = session.fromPartition(`cwv-fetch-${Date.now()}`);

  // Capture the status code from the main-frame navigation response
  let statusCode = 0;
  ses.webRequest.onHeadersReceived(
    { urls: ['*://*/*'] },
    (details, callback) => {
      // Only capture the top-level navigation, not sub-resources
      if (details.resourceType === 'mainFrame') {
        statusCode = details.statusCode;
      }
      callback({});
    },
  );

  const win = new BrowserWindow({
    show: false,
    width: 1280,
    height: 720,
    webPreferences: {
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
      session: ses,
      // A hidden window is throttled like a background tab; probes and
      // timers would run slower than in Playwright
      backgroundThrottling: false,
    },
  });

  try {
    // A new window has no renderer until its first navigation, and setting
    // emulation on a window with no renderer crashes Electron 40's main
    // process. A blank page gives it one before the viewport is set.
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
    const collector = await installCollector(win);

    const startTime = performance.now();

    // Navigate to the URL
    await win.loadURL(url);

    const loadTime = performance.now() - startTime;

    // Wait for dynamic content (mirrors Playwright fetcher's 1s wait)
    await new Promise((resolve) => setTimeout(resolve, 1000));

    // Get rendered HTML
    const html = await win.webContents.executeJavaScript(
      'document.documentElement.outerHTML',
    );

    // Measure Core Web Vitals: from the collector, or as before without it
    const collected = collector ? await readCollector(win) : null;
    const cwv = collected ?? (await measureCwvInWindow(win));

    // The same probe scripts the CLI runs through Playwright
    const probes = await runProbes((script) => win.webContents.executeJavaScript(script));

    return {
      html,
      statusCode,
      responseTime: Math.round(loadTime),
      cwv,
      probes,
    };
  } finally {
    win.destroy();
  }
}

/**
 * Install the shared measurement collector (`render/vitals.ts`) before
 * navigation, through the DevTools protocol's
 * `Page.addScriptToEvaluateOnNewDocument`: the hook Playwright's
 * `addInitScript` uses, so the page gets the same script in both engines.
 *
 * Returns false when it could not be installed (the debugger is taken, or
 * the web-vitals build is missing from the bundle); the window then measures
 * as it did before, and the rules that need the collector's readings fall
 * back to what they do without a render.
 */
async function installCollector(win: BrowserWindow): Promise<boolean> {
  try {
    const source = vitalsInitScript();
    const devtools = win.webContents.debugger;
    devtools.attach('1.3');
    await devtools.sendCommand('Page.enable');
    await devtools.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source });
    return true;
  } catch {
    return false;
  }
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
