/**
 * Installing the shared measurement collector (`render/vitals.ts`) in a
 * render window, through the DevTools protocol. Kept apart from the fetcher
 * so a unit test can drive it with a stand-in debugger.
 */

import type { Debugger } from 'electron';

/** The part of `webContents.debugger` the install uses */
export type CollectorDebugger = Pick<Debugger, 'attach' | 'detach' | 'sendCommand'>;

/**
 * How long the install may take. Both calls answer within milliseconds on a
 * window that has a page; a call that is never answered would otherwise hold
 * the render until the audit is cancelled.
 */
export const COLLECTOR_INSTALL_LIMIT_MS = 5000;

/**
 * Install the collector before navigation with
 * `Page.addScriptToEvaluateOnNewDocument`: the hook Playwright's
 * `addInitScript` uses, so the page gets the same script in both engines.
 *
 * Returns false when it could not be installed in time: the web-vitals build
 * is missing from the bundle, a call fails, or the calls take longer than
 * `limitMs`. The debugger is then detached, so a late answer cannot install
 * the collector after the window has moved on; the window measures as it did
 * before, and the rules that need the collector's readings fall back to what
 * they do without a render.
 */
export async function installCollector(
  devtools: CollectorDebugger,
  source: () => string,
  limitMs = COLLECTOR_INSTALL_LIMIT_MS,
): Promise<boolean> {
  const install = (async () => {
    const script = source();
    devtools.attach('1.3');
    await devtools.sendCommand('Page.enable');
    await devtools.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: script });
    return true;
  })().catch(() => false);

  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), limitMs);
  });

  const installed = await Promise.race([install, expired]);
  clearTimeout(timer);
  if (!installed) {
    try {
      devtools.detach();
    } catch {
      // Never attached
    }
  }
  return installed;
}
