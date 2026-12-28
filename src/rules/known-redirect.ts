/**
 * Where a URL redirects, from what the run already learned: the crawl's own
 * fetches and link checks. Nothing is asked for it.
 */
import type { AuditContext } from '../types.js';
import { urlServiceFor } from '../net/url-service.js';
import { observationFor } from '../site/first-hops.js';
import { landingKey } from '../site/redirect-aliases.js';

const MAX_HOPS = 10;

const isRedirect = (status: number) => status >= 300 && status < 400;

function withoutHash(url: string): string {
  const hash = url.indexOf('#');
  return hash === -1 ? url : url.slice(0, hash);
}

/** The next step from one exact URL: `null` when it answered without a redirect, `undefined` when nobody asked it */
async function nextHop(context: AuditContext, url: string): Promise<{ status?: number; to: string } | null | undefined> {
  const { site } = context;
  const seen = observationFor(site, url);
  const { first, end } = await urlServiceFor(context).known(url);
  for (const answer of [seen, first]) {
    if (!answer || answer.rateLimited || answer.status === 0) continue;
    return isRedirect(answer.status) && answer.location ? { status: answer.status, to: answer.location } : null;
  }
  if (end && !end.rateLimited && end.status > 0) {
    return withoutHash(end.finalUrl) === url ? null : { to: withoutHash(end.finalUrl) };
  }
  if (site) {
    const landing = landingKey(site, url);
    if (landing !== site.normalize(url)) return { to: landing };
  }
  return undefined;
}

/**
 * The URL that `url` ends at, and the status of its first redirect when the
 * run saw it.
 *
 * @returns `null` for a URL that answered without a redirect; `undefined` when
 *          this run has no answer from it
 */
export async function knownRedirect(context: AuditContext, url: string): Promise<{ status?: number; finalUrl: string } | null | undefined> {
  const start = withoutHash(url);
  const first = await nextHop(context, start);
  if (!first) return first;
  const passed = new Set([start]);
  let current = first.to;
  while (!passed.has(current) && passed.size < MAX_HOPS) {
    passed.add(current);
    const next = await nextHop(context, current);
    if (!next) break;
    current = next.to;
  }
  return { ...(first.status !== undefined && { status: first.status }), finalUrl: current };
}
