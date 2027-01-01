/**
 * What a crawl already learned about exact URLs: the first response each
 * form it fetched or checked gave (`site.formStatus`). A rule reads these before asking
 * the network, so a URL the crawl already asked is not asked again, and a
 * page linked as `/b` is judged by what `/b` answered, not by `/b/`.
 */
import type { SiteContext, UrlFailure, UrlObservation } from '../types.js';

/** Most redirects followed through observations before giving up */
const MAX_HOPS = 10;

/** What the crawl observed for this exact URL, if it asked it */
export function observationFor(site: SiteContext | undefined, url: string): UrlObservation | undefined {
  return site?.formStatus?.get(url);
}

/**
 * Where a URL's redirects lead and how many there were, read from the
 * crawl's observations alone, one first response per step.
 *
 * @returns the last URL and its status, with `loop` when a redirect came
 *          back to a URL already passed; `null` when a step got no answer or
 *          stayed rate-limited; `undefined` when the crawl did not observe
 *          some step, so the caller has to ask
 */
export function observedRedirectEnd(
  site: SiteContext | undefined,
  url: string
): { finalUrl: string; status: number; hops: number; loop?: true } | null | undefined {
  const seen = new Set<string>();
  let current = url;
  for (let hop = 0; hop <= MAX_HOPS; hop++) {
    if (seen.has(current)) return { finalUrl: current, status: 0, hops: hop, loop: true };
    seen.add(current);
    const observation = observationFor(site, current);
    if (!observation) return undefined;
    if (observation.rateLimited || observation.status === 0) return null;
    if (observation.status >= 300 && observation.status < 400 && observation.location) {
      current = observation.location;
      continue;
    }
    return { finalUrl: current, status: observation.status, hops: hop };
  }
  return null;
}

/** The address a URL's redirects lead to, as far as the crawl saw them; the URL itself when it does not redirect, or in a loop */
export function knownEnd(site: SiteContext, url: string): string {
  const seen = new Set([url]);
  let current = url;
  for (let hop = 0; hop < MAX_HOPS; hop++) {
    const observation = observationFor(site, current);
    if (!observation?.location || observation.status < 300 || observation.status >= 400) return current;
    if (seen.has(observation.location)) return url;
    seen.add((current = observation.location));
  }
  return url;
}

/**
 * Where a URL's redirects end, read from the crawl's observations alone.
 *
 * @returns the status the last response gave; `null` when a request on the
 *          way got no answer, stayed rate-limited or looped (could not
 *          verify, never broken); `undefined` when the crawl did not observe
 *          some step, so the caller has to ask
 */
export function observedFinalStatus(site: SiteContext | undefined, url: string): number | null | undefined {
  const seen = new Set<string>();
  let current = url;
  for (let hop = 0; hop <= MAX_HOPS; hop++) {
    if (seen.has(current)) return null;
    seen.add(current);
    const observation = observationFor(site, current);
    if (!observation) return undefined;
    if (observation.rateLimited) return null;
    // Fetched for content: the fetch already followed the redirects
    if (observation.finalStatus !== undefined) return observation.finalStatus === 0 ? null : observation.finalStatus;
    if (observation.status === 0) return null;
    if (observation.status >= 300 && observation.status < 400 && observation.location) {
      current = observation.location;
      continue;
    }
    return observation.status;
  }
  return null;
}

/**
 * Why a URL reached no page, read from the crawl's observations: the failure
 * of the step its redirects stopped at. Undefined when a step answered, or
 * was not observed.
 */
export function observedFailure(site: SiteContext | undefined, url: string): UrlFailure | undefined {
  let current = url;
  for (let hop = 0; hop <= MAX_HOPS; hop++) {
    const observation = observationFor(site, current);
    if (!observation) return undefined;
    if (observation.failure !== undefined) return observation.failure as UrlFailure;
    if (observation.location === undefined) return undefined;
    current = observation.location;
  }
  return undefined;
}
