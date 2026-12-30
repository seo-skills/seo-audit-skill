/**
 * What one render probe is. The probes themselves and the lists a render runs
 * are in `probes.ts`.
 */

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
