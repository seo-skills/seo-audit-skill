/**
 * A crawled page's phone layout, read in the render window that is already
 * open: the desktop app's half of `phone_layout`, as `readPhoneLayout` in
 * `src/crawler/playwright-fetcher.ts` is Playwright's. The window is given a
 * phone's screen through the DevTools protocol and the same probes run.
 */

import type { Debugger } from 'electron';
import { PHONE_LAYOUT_PROBES } from '@core/render/phone-layout.js';
import { runProbes } from '@core/render/probes.js';

/** The part of `webContents.debugger` this uses */
export type PhoneDebugger = Pick<Debugger, 'attach' | 'isAttached' | 'sendCommand'>;

/** The phone the CLI's mobile render is: `MOBILE_CONTEXT` in playwright-fetcher.ts */
const PHONE = { width: 393, height: 852, deviceScaleFactor: 3, mobile: true } as const;

/** Resolves once the page was laid out and painted again, or after half a second */
const settled = (first = '') =>
  `new Promise((done) => { ${first}requestAnimationFrame(() => requestAnimationFrame(() => done())); setTimeout(done, 500); })`;

/** The scale the page's viewport names, or null: a tab made narrower zooms out where a phone would not */
const INITIAL_SCALE = `(() => {
  const last = [...document.querySelectorAll('meta[name="viewport" i]')].pop();
  const match = /(?:^|[,;\\s])initial-scale\\s*=\\s*([\\d.]+)/i.exec(last?.content ?? '');
  return match ? Number(match[1]) : null;
})()`;

/**
 * Lay the open page out at a phone's width and run the phone-layout probes.
 * The last thing a render does: the window keeps the phone's screen.
 */
export async function readPhoneLayout(
  devtools: PhoneDebugger,
  evaluate: (script: string) => Promise<unknown>,
): Promise<Record<string, unknown>> {
  if (!devtools.isAttached()) devtools.attach('1.3');
  await devtools.sendCommand('Emulation.setDeviceMetricsOverride', { ...PHONE });
  await devtools.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: true });
  await evaluate(settled('scrollTo(0, 0); '));
  const scale = await evaluate(INITIAL_SCALE);
  if (typeof scale === 'number' && scale >= 0.25 && scale <= 5) {
    await devtools.sendCommand('Emulation.setPageScaleFactor', { pageScaleFactor: scale });
    await evaluate(settled());
  }
  return runProbes(evaluate, PHONE_LAYOUT_PROBES);
}
