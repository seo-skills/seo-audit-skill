/**
 * What a crawl is waiting for, in words: the site's Crawl-delay, or a host that
 * rate-limited it. Under either the numbers stand still for a while, which
 * without a reason reads as a run that died.
 */
import type { AuditRunArgs, RunState } from '../../electron/shared/ipc-types.js';
import { waitReason } from '../../src/audit/check-words.js';
import { formatDuration } from './eta.js';

export interface RateLimit {
  /** What the agent says, with the seconds left in it */
  sentence: string;
  /** The same without a number that changes, for a screen reader to say once */
  announced: string;
}

/** The host waited for, until an answer has come after the wait; null when there is none */
export function rateLimit(run: Pick<RunState, 'waiting'>, now: number): RateLimit | null {
  const { waiting } = run;
  if (!waiting) return null;
  const left = Math.ceil((Date.parse(waiting.until) - now) / 1000);
  const why = waitReason(waiting);
  if (waiting.reason !== 'rate-limited') return { sentence: `${why}.`, announced: `Waiting: ${waiting.host} ${waiting.reason === 'pace' ? 'is asked slowly' : 'does not answer'}` };
  return { sentence: `${why}. ${left > 0 ? `Asking again in ${formatDuration(left)}` : 'Asking again now'}.`, announced: `${why}; waiting before asking again` };
}

/** The pace robots.txt sets, and what it comes to for this crawl; null without one, and once the pages are read */
export function crawlDelay(run: Pick<RunState, 'crawlDelay' | 'phase' | 'checks'>): { pace: string; cost: string } | null {
  const { crawlDelay: delay } = run;
  if (!delay || (run.phase !== 'crawling' && !run.checks)) return null;
  return {
    pace: `One request every ${formatDuration(delay.delayMs / 1000)}`,
    cost:
      `The robots.txt of ${delay.host} asks for this pause, so the bar stands still between pages. The crawl may take up to ` +
      `${formatDuration(delay.projectedMs / 1000)}${delay.checks ? `, with up to ${delay.checks}` : ''}; link, image and rule requests wait too, and come on top.`,
  };
}

/** The run again, asking for the same but not honouring the Crawl-delay */
export function withoutCrawlDelay(args: NonNullable<RunState['args']>): Omit<AuditRunArgs, 'url'> {
  // `config` is what the run read, not something it asked for
  const { url: _url, config: _config, maxDuration, ...asked } = args;
  return { ...asked, ...(maxDuration !== null && { maxDuration }), ignoreCrawlDelay: true };
}
