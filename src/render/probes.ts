/**
 * Render probes: scripts run inside the rendered page that return JSON.
 *
 * Some checks need what only a browser knows: an image's displayed size, the
 * accessibility tree. A probe is a script string, so the CLI (Playwright's
 * `page.evaluate`) and the desktop app (`webContents.executeJavaScript`) run
 * the same code. Each result lands on `context.probes[id]`; a missing result
 * means the rule is not measured.
 */

import { IMAGE_SIZING_PROBE } from './image-sizing.js';
import { AXE_PROBE } from './axe.js';
import { PHONE_LAYOUT_PROBES } from './phone-layout.js';

/** What a fetcher can measure in the page; the web and desktop run pages show these */
export type ProbeFamily = 'imageSizing' | 'accessibilityEngine' | 'phoneLayout';

export interface RenderProbe {
  id: string;
  family: ProbeFamily;
  /**
   * JavaScript evaluated in the page; its value (a Promise is awaited) is the
   * result. A function supplies it lazily, for a script too large to build
   * when no render runs.
   */
  script: string | (() => Promise<string>);
  timeoutMs: number;
}

/** Every probe a render runs, in order */
export const RENDER_PROBES: RenderProbe[] = [IMAGE_SIZING_PROBE, AXE_PROBE];

/**
 * What the mobile render runs: the same probes, then font sizes, content
 * width and tap targets at the phone's width. Only that render lays the page
 * out as a phone does, so the phone-layout probes run nowhere else.
 */
export const MOBILE_RENDER_PROBES: RenderProbe[] = [...RENDER_PROBES, ...PHONE_LAYOUT_PROBES];

/** Results by probe id; a probe that threw or timed out is absent */
export type ProbeResults = Record<string, unknown>;

/**
 * Run each probe through `evaluate`, one at a time, each within its timeout.
 * A failure leaves that probe's result out and the others still run.
 */
export async function runProbes(
  evaluate: (script: string) => Promise<unknown>,
  probes: RenderProbe[] = RENDER_PROBES
): Promise<ProbeResults> {
  const results: ProbeResults = {};
  for (const probe of probes) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const script = typeof probe.script === 'function' ? await probe.script() : probe.script;
      const value = await Promise.race([
        evaluate(script),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error(`probe ${probe.id} timed out`)), probe.timeoutMs);
        }),
      ]);
      // Plain JSON only: what a rule reads must survive storage and IPC
      results[probe.id] = JSON.parse(JSON.stringify(value ?? null));
    } catch {
      // Absent: the rules that need it report not measured
    } finally {
      clearTimeout(timer);
    }
  }
  return results;
}
