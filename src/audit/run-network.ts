/**
 * The network a run goes through: its policy, its recordings and its one URL
 * service.
 */
import { explainCertificateError } from '../net/certificate-error.js';
import { countRequests, pinEntryRedirects, type RequestTally } from '../net/fetch.js';
import { policyForTarget, runWithNetPolicy, type NetPolicy } from '../net/policy.js';
import { currentReplay, ReplaySession, type ReplayManifest, type ReplayOptions } from '../net/replay.js';
import { UrlService, type StatusCache } from '../net/url-service.js';
import { throwIfAborted } from '../shared/errors.js';
import { LinkCache } from '../storage/link-cache.js';
import type { ResolvedAuditorOptions } from './auditor-options.js';
import type { PhaseReading } from './crawl-phases.js';

/** Told the manifest of a replayed run when it ends; `undefined` when one starts */
type OnManifest = (manifest: ReplayManifest | undefined) => void;

/**
 * Run `fn` with every request it makes under this run's network policy.
 * See `net/policy.ts`.
 */
export async function underNetPolicy<T>(
  url: string,
  options: Pick<ResolvedAuditorOptions, 'network' | 'signal' | 'replay' | 'timeout'>,
  onManifest: OnManifest,
  fn: () => Promise<T>,
  trace?: PhaseReading
): Promise<T> {
  const { mode, allowHosts } = options.network;
  throwIfAborted(options.signal);
  const started = Date.now();
  const replay = options.replay;
  // Playback makes no request and no DNS lookup, so no policy to work out
  if (replay?.mode === 'playback') return withReplay(replay, { blockPrivate: false, allowHosts: new Set() }, onManifest, fn);
  const base = await policyForTarget(url, mode ?? 'auto', allowHosts ?? []);
  // The start URL's redirects are followed here for a local target, before
  // the run begins: `trace` receives the requests and the time
  const tally: RequestTally = { requests: 0 };
  const policy =
    (mode ?? 'auto') === 'auto'
      ? await countRequests(tally, () => pinEntryRedirects(url, base, { timeoutMs: options.timeout, signal: options.signal }))
      : base;
  if (trace) Object.assign(trace, { ms: Date.now() - started, requests: tally.requests });
  if (replay) return withReplay(replay, policy, onManifest, fn);
  return runWithNetPolicy(policy, fn);
}

/** Run `fn` against the recordings in `replay.dir`, then keep the run's manifest */
async function withReplay<T>(replay: ReplayOptions, policy: NetPolicy, onManifest: OnManifest, fn: () => Promise<T>): Promise<T> {
  onManifest(undefined);
  const session = await ReplaySession.open(replay, policy);
  try {
    return await runWithNetPolicy({ ...policy, replay: session }, fn);
  } finally {
    onManifest(await session.finish());
  }
}

/**
 * The link cache a run opens when `externalLinks.cacheTtlDays` asks for one.
 * The caller closes it; a cache the options carry is their owner's to close.
 */
export function openLinkCache(ext: ResolvedAuditorOptions['externalLinks']): LinkCache | undefined {
  // A replayed run never reads answers from an earlier run
  if (ext.cache || ext.enabled === false || (ext.cacheTtlDays ?? 0) <= 0 || currentReplay()) return undefined;
  try {
    return new LinkCache({ ttlDays: ext.cacheTtlDays });
  } catch (error) {
    // A link cache that cannot open costs speed, not correctness
    console.error(`Link cache unavailable, checking every link fresh: ${error instanceof Error ? error.message : error}`);
    return undefined;
  }
}

/** @param ownConcurrency - Requests at once to the site's own host */
export function createUrlService(
  siteUrl: string,
  options: Pick<ResolvedAuditorOptions, 'externalLinks' | 'perHostConcurrency' | 'maxRetryAfterMs' | 'signal'>,
  cache: StatusCache | null,
  ownConcurrency?: number
): UrlService {
  const ext = options.externalLinks;
  return new UrlService({
    siteUrl,
    ...(ext.timeoutMs !== undefined && { timeoutMs: ext.timeoutMs }),
    ...(ext.concurrency !== undefined && { concurrency: ext.concurrency }),
    ...(options.perHostConcurrency !== undefined && { perHostConcurrency: options.perHostConcurrency }),
    ...(ownConcurrency !== undefined && { ownConcurrency }),
    cache,
    refresh: ext.refresh ?? false,
    maxRetryAfterMs: options.maxRetryAfterMs,
    ...(options.signal && { signal: options.signal }),
  });
}

/**
 * Run an audit; when its start page is refused because a certificate has
 * expired or is not valid yet, say which certificate and the date. Only the
 * certificate is read, by one handshake: a page is never fetched over a
 * connection that did not verify.
 */
export async function datingBadCertificate<T>(url: string, urls: UrlService, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw await explainCertificateError(error, url, (failedUrl) => urls.certificate(failedUrl));
  }
}
