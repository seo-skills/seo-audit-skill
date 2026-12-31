/**
 * Time the pages that came out slow once more, when the crawl is over.
 *
 * A page is timed once while other pages, their images and perhaps a browser
 * share the line with it, so a connection that had to be retried reads as a
 * slow server. The second reading is made with nothing else under way, and is the
 * faster of two requests when the first of them is slow as well.
 */
import type { AuditContext } from '../types.js';
import { TTFB_GOOD_MS, TTFB_POOR_MS } from '../rules/perf/ttfb-thresholds.js';
import { SLOW_RESPONSE_MS } from '../rules/technical/timeout.js';
import { currentReplay } from '../net/replay.js';
import { AuditAbortedError, throwIfAborted } from '../shared/errors.js';
import type { AuditRun } from './audit-run.js';
import type { ResolvedAuditorOptions } from './auditor-options.js';
import type { RuleSelection } from './rule-selection.js';

/** The most pages one run times again, and the longest it spends on them */
const MAX_PAGES = 100;
const BUDGET_MS = 120_000;
/** Pages in a row that are slow again: the site is slow, and is left alone */
const SLOW_IN_A_ROW = 5;

const READERS = ['perf-response-time', 'cwv-ttfb', 'cwv-lcp', 'cwv-fcp', 'perf-lcp-subparts', 'technical-timeout'];

/** Whether a rule would call this page's server slow, with no other reading to say otherwise */
function cameOutSlow({ statusCode, responseTime, cwv }: AuditContext): boolean {
  if (statusCode < 200 || statusCode > 299) return false;
  if (responseTime >= SLOW_RESPONSE_MS) return true;
  // The run's own request already disagrees with a render that was slow alone
  return cwv?.ttfb === undefined ? responseTime > TTFB_GOOD_MS : cwv.ttfb > TTFB_POOR_MS && responseTime > TTFB_GOOD_MS;
}

/** From both ends of the crawl in turn: the line can have been slow for one part of it alone */
function fromBothEnds<T>(pages: readonly T[]): T[] {
  return pages.map((_, i) => pages[i % 2 === 0 ? i / 2 : pages.length - (i + 1) / 2]!);
}

/** The poorest first, for what the limits leave no time to ask. So few that all are asked keep the crawl's order */
function inAskingOrder(pages: readonly AuditContext[]): AuditContext[] {
  const isPoor = (page: AuditContext) => page.responseTime > TTFB_POOR_MS;
  const groups = [pages.filter(isPoor), pages.filter((page) => !isPoor(page))];
  return groups.flatMap((group) => (pages.length > SLOW_IN_A_ROW ? fromBothEnds(group) : group));
}

/**
 * Request each page that came out slow once more, one at a time, and leave the
 * reading on its context as `responseTimeAgain`. The requests take the crawl's
 * turns, so they keep its delay; a host that refuses one, or gives an error,
 * is asked no more. A page not reached keeps its one reading, marked as
 * unconfirmed when another page was fast the second time or got no answer: then
 * the line was slow, and one reading says nothing about the server.
 */
export async function timeSlowPagesAgain(
  { urls }: Pick<AuditRun, 'urls'>,
  pages: readonly AuditContext[],
  rules: Pick<RuleSelection, 'willRun'>,
  options: Pick<ResolvedAuditorOptions, 'signal' | 'timeout'>
): Promise<void> {
  // A replayed run has each page's recorded time, and no second one
  if (!urls || currentReplay() || !READERS.some((id) => rules.willRun(id))) return;
  const all = pages.filter(cameOutSlow);
  const slow = inAskingOrder(all).slice(0, MAX_PAGES);
  if (slow.length === 0) return;
  const budget = new AbortController();
  const timer = setTimeout(() => budget.abort(), BUDGET_MS);
  const left = new Set<string>();
  let slowInARow = 0;
  let lineWasSlow = false;
  try {
    for (const context of slow) {
      const { host } = new URL(context.url);
      if (left.has(host)) continue;
      const ask = async (nth: 1 | 2) => {
        const answer = await urls.get(context.url, { method: 'GET', timed: nth, timeoutMs: options.timeout }, budget.signal);
        throwIfAborted(options.signal);
        return answer;
      };
      const isFast = (ms: number | undefined) => ms !== undefined && ms <= (context.responseTime > TTFB_POOR_MS ? TTFB_POOR_MS : TTFB_GOOD_MS);
      let answer = await ask(1);
      // Slow again may be the time to connect: the next request finds the connection open
      if (answer.status >= 200 && answer.status <= 299 && !isFast(answer.responseMs)) {
        const next = await ask(2);
        if (next.status >= 200 && next.status <= 299 && (next.responseMs ?? Infinity) < (answer.responseMs ?? Infinity)) answer = next;
      }
      if (answer.status < 200 || answer.status > 299 || answer.responseMs === undefined) {
        // No answer is slow again, or the line; a refusal says to stay away
        if (answer.status === 0) lineWasSlow = true;
        else left.add(host);
      } else {
        context.responseTimeAgain = answer.responseMs;
      }
      const fast = isFast(context.responseTimeAgain);
      lineWasSlow ||= fast;
      slowInARow = fast ? 0 : slowInARow + 1;
      if (slowInARow >= SLOW_IN_A_ROW) return;
    }
  } catch (error) {
    if (error instanceof AuditAbortedError || !budget.signal.aborted) throw error;
  } finally {
    clearTimeout(timer);
    if (lineWasSlow) for (const context of all) if (context.responseTimeAgain === undefined) context.responseTimeUnconfirmed = true;
  }
}
