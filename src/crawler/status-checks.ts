/**
 * The status checks a crawl makes beside its page fetches: what a URL
 * answers first, asked without reading its page.
 */
import { throwIfAborted, rethrowIfAborted } from '../shared/errors.js';
import type { UrlObservation } from '../types.js';
import type { UrlInfo, UrlService } from '../net/url-service.js';
import type { StatusCheckProgress } from './crawl-types.js';
import { LOOK_AGAIN_AFTER_MS, ASSUMED_CHECK_MS } from './crawl-limits.js';
import { Frontier } from './frontier.js';
import { observationOf } from './site-page-info.js';
import { hostOf } from './scope.js';
import type { HostPacing } from './host-pacing.js';

/** The crawl a round of status checks belongs to */
export interface StatusCheckRun {
  /** The run's request service; without one every URL counts as not checked */
  urlService: UrlService | undefined;
  pacing: HostPacing;
  concurrency: number;
  /** The crawl covers several hosts, which take turns by their delays */
  wide: boolean;
  /** When to stop starting checks, and to stop one still under way */
  deadline?: number | undefined;
  /** With it, `onStatusChecks` is told when the checks start, after each answer, and when they end */
  kind?: StatusCheckProgress['kind'] | undefined;
  signal?: AbortSignal | undefined;
  onStatusChecks?: ((progress: StatusCheckProgress) => void) | undefined;
}

export interface StatusCheckResult {
  observed: Map<string, UrlObservation>;
  /** URLs the time limit left unasked */
  notChecked: number;
  /** URLs skipped because their host was given up */
  givenUp: number;
}

/**
 * Ask each URL what it answers first (status, `Location`, headers), without
 * following redirects, through the run's request service: a HEAD, confirmed
 * with GET when the HEAD fails. Each request waits its turn like a page
 * fetch, so Crawl-delay and the per-host delay space them too. Stops
 * starting requests at `deadline`, and stops a check still under way there
 * (a 429 being waited out): it counts as not checked.
 *
 * A check that got no answer is kept with its failure: it means "could not
 * verify", never "broken".
 */
export async function checkStatuses(urls: string[], run: StatusCheckRun): Promise<StatusCheckResult> {
  const observed = new Map<string, UrlObservation>();
  const service = run.urlService;
  if (!service) return { observed, notChecked: urls.length, givenUp: 0 };
  const { deadline, pacing } = run;
  const stop = deadline === undefined ? undefined : AbortSignal.timeout(Math.max(0, deadline - Date.now()));
  // With several hosts, whichever may be asked soonest goes next: one with a
  // long Crawl-delay does not hold up the others' checks
  const byHost = run.wide ? new Frontier(hostOf) : null;
  if (byHost) for (const url of urls) byHost.push(url);
  let next = 0;
  const takeNext = async (): Promise<string> => {
    if (!byHost) return urls[next - 1]!;
    for (;;) {
      const [soonest] = byHost
        .fronts()
        .map(({ lane, next: { url } }) => ({ lane, startsAt: pacing.state(lane).abandoned ? 0 : pacing.earliestStart(url) }))
        .sort((a, b) => a.startsAt - b.startsAt);
      const waitMs = soonest!.startsAt - Date.now();
      if (waitMs <= LOOK_AGAIN_AFTER_MS || stop?.aborted) return byHost.take(soonest!.lane)!;
      // Each worker has one URL to its name, so a front is always left
      await pacing.sleep(waitMs - LOOK_AGAIN_AFTER_MS / 2, stop);
      throwIfAborted(run.signal);
    }
  };
  let notChecked = 0;
  let givenUp = 0;
  const outOfTime = () => deadline !== undefined && Date.now() >= deadline;
  const kind = run.kind;
  const report = (done: boolean) => {
    if (kind && urls.length > 0) {
      run.onStatusChecks?.({ kind, checked: observed.size, total: urls.length, done });
    }
  };
  report(false);
  const worker = async () => {
    while (next < urls.length) {
      throwIfAborted(run.signal);
      if (outOfTime()) {
        notChecked += urls.length - next;
        next = urls.length;
        return;
      }
      next++;
      const url = await takeNext();
      if (pacing.state(hostOf(url)).abandoned) {
        givenUp++;
        continue;
      }
      await pacing.waitForTurn(url, stop);
      if (outOfTime()) {
        notChecked++;
        continue;
      }
      let info: UrlInfo;
      try {
        // A GET after a refused HEAD is a second request: it waits its turn too
        info = await service.firstHop(url, stop, () => pacing.waitForTurn(url, stop));
      } catch (error) {
        rethrowIfAborted(error, run.signal);
        if (!stop?.aborted) throw error;
        notChecked++;
        continue;
      }
      // The service gives up at once on a pause that ends after the limit: no answer either
      if (info.retryCut || info.failure === 'time-limit') {
        notChecked++;
        continue;
      }
      observed.set(url, observationOf(info));
      report(false);
    }
  };
  const workers = Math.max(1, Math.min(run.concurrency, urls.length));
  await Promise.all(Array.from({ length: workers }, worker));
  report(true);
  return { observed, notChecked, givenUp };
}

/** What decides the status checks' share of a crawl's time limit */
export interface ChecksReserve {
  deadline: number;
  /** When the crawl started */
  startedAt: number;
  /** Requests allowed in flight to one host */
  parallel: number;
  /** The gap the host asks for: the larger of `delay_ms`, the per-host delay and Crawl-delay */
  gapMs: number;
  /** How many status checks may follow the page crawl */
  allowance: number;
  /** The run's reserved checks, among them */
  reserved: number;
  /** The other linked forms known and not yet answered, counted when asked */
  formsLeft: () => number;
}

/**
 * The share of the time limit the status checks after the page crawl may
 * need, so a crawl that fills its limit still leaves them their turn. One
 * check per gap the host asks for (the larger of `delay_ms`, the per-host
 * delay and Crawl-delay), or per {@link ASSUMED_CHECK_MS} spread over the
 * requests allowed in flight, whichever is longer. Never more than half the
 * limit: the pages come first.
 */
export function checksReserveMs({ deadline, startedAt, parallel, gapMs, allowance, reserved, formsLeft }: ChecksReserve): number {
  const half = Math.max(0, (deadline - startedAt) / 2);
  const perCheck = Math.max(gapMs, ASSUMED_CHECK_MS / parallel);
  const upper = Math.min(half, allowance * perCheck);
  // Far from the limit, the bound is enough; near it, count the forms known
  if (upper === 0 || Date.now() < deadline - upper) return upper;
  return Math.min(half, (formsLeft() + reserved) * perCheck);
}
