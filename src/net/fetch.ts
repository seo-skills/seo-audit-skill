/**
 * The one way the engine makes an HTTP request.
 *
 * Every request goes through `netFetch`, so the run's network policy applies
 * to all of them: page fetches, robots.txt, sitemaps, redirect probes and
 * rule checks alike. A test fails on any bare `fetch(` elsewhere in `src/`.
 *
 * Under a blocking policy the request goes through an undici agent whose
 * connector checks every connection it opens:
 * - a hostname is resolved once, checked, and the socket is opened to that
 *   same address, so a DNS answer that changes between check and connect
 *   (DNS rebinding) cannot slip through;
 * - an IP literal, which skips the resolver entirely, is checked directly;
 * - redirects open new connections through the same connector, so a public
 *   page that redirects to 127.0.0.1 is refused at the hop.
 *
 * With `HTTPS_PROXY` or `HTTP_PROXY` set, requests go through that proxy
 * instead, which resolves the names itself: see `proxy.ts` for what the guard
 * can still check then.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { isIP } from 'node:net';
import { Agent, buildConnector, Dispatcher } from 'undici';
import { isBlockedAddress, isMetadataAddress, PrivateAddressError } from './address.js';
import { rethrowIfAborted, throwIfAborted } from '../shared/errors.js';
import { currentNetPolicy, hostPortKey, pinKey, privateAddressesOf, runWithNetPolicy, type NetPolicy } from './policy.js';
import { getUserAgent } from '../crawler/user-agent.js';
import { ReplayMissError } from './replay-miss.js';
import { deliverError } from './deliver-error.js';
import { KeptConnections, MAX_SENDS } from './head-connections.js';
import { HopWatcher, type AnswerWatch } from './hop-watcher.js';
import { bodyReadError } from './failure-words.js';
import { MAX_RESPONSE_HEADER_BYTES, dispatchThrough, proxyFor, proxySettings, type ProxySettings } from './proxy.js';

type LookupCallback = (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

/**
 * A resolver that refuses private addresses, except the ones a pinned host
 * resolved to. Another name for a pinned machine (the audited host redirecting
 * to its www or full name) connects to the pinned addresses only, so it reaches
 * nothing an IP literal of the target could not.
 */
function guardedLookupFor(pinnedAddresses: ReadonlySet<string>) {
  return (hostname: string, options: object, callback: LookupCallback): void => {
    dnsLookup(hostname, { ...options, all: true, verbatim: true }, (err, addresses) => {
      if (err) return callback(err, []);
      let list = addresses as LookupAddress[];
      const refused = list.find((a) => isBlockedAddress(a.address) && !pinnedAddresses.has(a.address));
      if (refused) {
        const pinned = list.filter((a) => pinnedAddresses.has(a.address));
        if (pinned.length === 0) {
          return callback(new PrivateAddressError(hostname, refused.address) as unknown as NodeJS.ErrnoException, []);
        }
        list = pinned;
      }
      const wantsAll = (options as { all?: boolean }).all === true;
      if (wantsAll) return callback(null, list);
      callback(null, list[0].address, list[0].family);
    });
  };
}

/** A resolver that answers with the addresses a host was pinned to, never DNS */
export function pinnedLookup(addresses: readonly string[]) {
  const list: LookupAddress[] = addresses.map((address) => ({ address, family: isIP(address) }));
  return (_hostname: string, options: object, callback: LookupCallback): void => {
    process.nextTick(() => {
      if ((options as { all?: boolean }).all === true) return callback(null, list);
      callback(null, list[0].address, list[0].family);
    });
  };
}

type Lookup = ReturnType<typeof guardedLookupFor>;

/** Every address the policy's pinned hosts resolved to */
const pinnedAddressesOf = (policy: NetPolicy): ReadonlySet<string> => new Set([...(policy.pinnedHosts?.values() ?? [])].flat());

/**
 * How a connection to `hostname:port` finds its address under a blocking
 * policy: plain DNS for an allowed host, the pinned addresses for a pinned
 * one, else `guarded`.
 *
 * @throws PrivateAddressError for an IP literal the policy refuses, which no
 *         resolver would ever see
 */
function guardedRoute(policy: NetPolicy, guarded: Lookup, pinnedAddresses: ReadonlySet<string>, hostname: string, port: string): Lookup {
  // Plain DNS, through the same resolver as every other connection
  if (policy.allowHosts.has(hostPortKey(hostname, port))) return dnsLookup as never;
  const bare = pinKey(hostname);
  const pinned = policy.pinnedHosts?.get(bare);
  if (pinned) return pinnedLookup(pinned);
  if (isIP(bare) && isBlockedAddress(bare) && !pinnedAddresses.has(bare)) throw new PrivateAddressError(hostname, bare);
  return guarded;
}

/**
 * The part of the guard a proxied request still has: an IP literal the policy
 * refuses is refused. A name is the proxy's to resolve, so it is not looked up.
 *
 * @throws PrivateAddressError
 */
export function refusePrivateLiteral(policy: NetPolicy, url: URL): void {
  if (!policy.blockPrivate) return;
  const port = url.port || (url.protocol === 'https:' ? '443' : '80');
  guardedRoute(policy, dnsLookup as never, pinnedAddressesOf(policy), url.hostname, port);
}

/**
 * The resolver for a connection the engine opens itself rather than through
 * {@link netFetch} (the certificate reading in `tls.ts`), so it reaches what a
 * request to the same host would and nothing else.
 *
 * @throws PrivateAddressError for an IP literal the policy refuses
 */
export function lookupUnder(policy: NetPolicy, hostname: string, port: string): Lookup {
  if (!policy.blockPrivate) return dnsLookup as never;
  const pinnedAddresses = pinnedAddressesOf(policy);
  return guardedRoute(policy, guardedLookupFor(pinnedAddresses), pinnedAddresses, hostname, port);
}

/**
 * Agents kept for reuse, least recently used first. Each pinned local or
 * intranet target has its own, so a long-lived dashboard or desktop process
 * would otherwise keep one per target it ever audited.
 */
const agents = new Map<string, Agent>();
const MAX_AGENTS = 8;

/** How many agents are kept; for tests */
export function cachedAgentCount(): number {
  return agents.size;
}

/** One agent per distinct allow-list and pin set, reused across requests */
function agentFor(policy: NetPolicy): Agent {
  const key = JSON.stringify([[...policy.allowHosts].sort(), [...(policy.pinnedHosts ?? [])].sort()]);
  const existing = agents.get(key);
  if (existing) {
    agents.delete(key);
    agents.set(key, existing);
    return existing;
  }

  const pinnedAddresses = pinnedAddressesOf(policy);
  const guarded = guardedLookupFor(pinnedAddresses);
  const base = buildConnector({ lookup: guarded as never });
  const agent = new Agent({
    maxHeaderSize: MAX_RESPONSE_HEADER_BYTES,
    connect: (options, callback) => {
      const port = options.port || (options.protocol === 'https:' ? '443' : '80');
      let lookup: Lookup;
      try {
        lookup = guardedRoute(policy, guarded, pinnedAddresses, options.hostname, port);
      } catch (error) {
        callback(error as Error, null);
        return;
      }
      return (lookup === guarded ? base : buildConnector({ lookup: lookup as never }))(options, callback);
    },
  });
  agents.set(key, agent);
  // close() lets requests already on the evicted agent finish; the next
  // request of that run asks agentFor again and gets a fresh one
  for (const [oldKey, oldAgent] of agents) {
    if (agents.size <= MAX_AGENTS) break;
    agents.delete(oldKey);
    oldAgent.close().catch(() => {});
  }
  return agent;
}

/** The agent for requests under a policy that blocks nothing */
let openAgent: Agent | undefined;

/**
 * The dispatcher a request under `policy` leaves the machine through: the
 * guarded agent, or a plain one when nothing is blocked. For callers that
 * dispatch themselves (the replay layer's recorder) rather than through
 * {@link netFetch}.
 */
export function networkDispatcher(policy: NetPolicy): Dispatcher {
  const direct = () => (policy.blockPrivate ? agentFor(policy) : (openAgent ??= new Agent({ maxHeaderSize: MAX_RESPONSE_HEADER_BYTES })));
  const proxies = proxySettings();
  return proxies ? new ProxyRouter(policy, proxies, direct) : direct();
}

/**
 * Sends each request, and each redirect hop, through the proxy its URL calls
 * for or directly. Holds no connection of its own: the agents behind it are
 * shared, so one is made per request.
 */
class ProxyRouter extends Dispatcher {
  constructor(
    private readonly policy: NetPolicy,
    private readonly proxies: ProxySettings,
    private readonly direct: () => Dispatcher
  ) {
    super();
  }

  override dispatch(options: Dispatcher.DispatchOptions, handler: Dispatcher.DispatchHandler): boolean {
    const url = new URL(String(options.origin));
    const proxy = proxyFor(url, this.proxies, this.policy);
    if (!proxy) return this.direct().dispatch(options, handler);
    try {
      refusePrivateLiteral(this.policy, url);
    } catch (error) {
      return deliverError(handler, error as Error);
    }
    return dispatchThrough(proxy, options, handler);
  }
}

/** Most redirects followed from a private entry page when pinning its hops */
const MAX_ENTRY_HOPS = 5;

/**
 * Pin the private hosts a private target's entry page redirects through.
 *
 * Auto mode pins a local or intranet target to the addresses it resolved to.
 * Such a site often answers its start URL with a redirect to another private
 * name: a short name to its full name, a service behind a proxy, a sign-in
 * hop. Each hop that resolves only to private addresses is pinned the same
 * way, so the audit reaches the page it was asked for. Only the entry chain
 * is followed: a private address a page links to later is still refused, and
 * a metadata or link-local hop is never pinned.
 *
 * Each hop waits as long as the run's own page request would (`timeoutMs`),
 * and a cancelled run sends nothing and stops at once.
 */
export async function pinEntryRedirects(
  targetUrl: string,
  policy: NetPolicy,
  options: { timeoutMs?: number; signal?: AbortSignal } = {}
): Promise<NetPolicy> {
  if (!policy.blockPrivate || !policy.pinnedHosts || policy.pinnedHosts.size === 0) return policy;
  const { timeoutMs = 30_000, signal } = options;
  const pins = new Map(policy.pinnedHosts);
  let url = targetUrl;
  for (let hop = 0; hop < MAX_ENTRY_HOPS; hop++) {
    throwIfAborted(signal);
    let location: string | null;
    try {
      const timeout = AbortSignal.timeout(timeoutMs);
      const response = await runWithNetPolicy({ ...policy, pinnedHosts: pins }, () =>
        netFetch(url, {
          redirect: 'manual',
          headers: { 'User-Agent': getUserAgent() },
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        })
      );
      await response.body?.cancel().catch(() => {});
      location = response.status >= 300 && response.status < 400 ? response.headers.get('location') : null;
    } catch (error) {
      rethrowIfAborted(error, signal);
      break; // the audit's own request reports what went wrong
    }
    if (!location) break;
    let next: URL;
    try {
      next = new URL(location, url);
    } catch {
      break;
    }
    if (next.protocol !== 'http:' && next.protocol !== 'https:') break;
    const key = pinKey(next.hostname);
    if (!pins.has(key)) {
      const addresses = await privateAddressesOf(next.hostname);
      // A public hop needs no pin; a metadata or link-local one never gets one
      if (!addresses || addresses.some((address) => isMetadataAddress(address))) break;
      pins.set(key, addresses);
    }
    url = next.href;
  }
  return pins.size === policy.pinnedHosts.size ? policy : { ...policy, pinnedHosts: pins };
}

/** Requests made by one part of a run; see {@link countRequests} */
export interface RequestTally {
  requests: number;
}

const tallies = new AsyncLocalStorage<RequestTally>();

/**
 * Run `fn` with every request it makes, however deep, counted in `tally`.
 * A request is counted where it was started, so a status check one part
 * started and another part awaited counts once, for the first.
 */
export function countRequests<T>(tally: RequestTally, fn: () => T): T {
  return tallies.run(tally, fn);
}

/**
 * `fetch`, under the current run's network policy.
 *
 * With no blocking policy and no proxy this is the platform `fetch`, which
 * only reads longer response headers. Under a policy,
 * a refused destination rejects like a network error, with a
 * {@link PrivateAddressError} as its cause. A run that replays recordings
 * (`replay.ts`) is answered from them instead.
 *
 * @param told - Told each answer on the way when redirects are followed, and
 *        the size of what arrives. Never told by a replayed run
 */
export async function netFetch(input: string | URL, init?: RequestInit, told?: AnswerWatch): Promise<Response> {
  const tally = tallies.getStore();
  if (tally) tally.requests++;
  const policy = currentNetPolicy();
  if (policy.replay) return policy.replay.fetch(input, init);
  // Playback promises no request at all: one made outside a replayed run
  // (a command that does not replay) fails as a miss instead of going out
  if (process.env['SEOMATOR_REPLAY']?.trim() === 'playback') {
    const method = (init?.method ?? 'GET').toUpperCase();
    throw new ReplayMissError(method, String(input), process.env['SEOMATOR_REPLAY_DIR'] ?? '(no SEOMATOR_REPLAY_DIR)');
  }
  const watched = (network: Dispatcher): Dispatcher => (told ? new HopWatcher(network, told) : network);
  if (!policy.blockPrivate) {
    // A caller with a dispatcher of its own (the update check) keeps it
    if ((init as { dispatcher?: unknown } | undefined)?.dispatcher) return globalThis.fetch(input, init);
    if (!proxySettings()) return globalThis.fetch(input, { ...init, dispatcher: watched(networkDispatcher(policy)) } as RequestInit);
  }

  // The platform fetch with a guarded dispatcher, rather than undici's own
  // fetch: one fetch implementation for every request, policy or not.
  const send = (network: Dispatcher) =>
    globalThis.fetch(input, { ...init, dispatcher: watched(network) } as RequestInit);
  const network = networkDispatcher(policy);
  const repeatable = !init?.method || init.method === 'GET' || init.method === 'HEAD';
  for (let sends = 1; ; sends++) {
    const kept = new KeptConnections(network);
    try {
      return await send(kept);
    } catch (error) {
      if (!repeatable || init?.signal?.aborted || !kept.mayAskAgain(error) || sends === MAX_SENDS) throw error;
      if (tally) tally.requests++;
    }
  }
}

/** A body larger than its cap; the request is abandoned at the cap */
export class BodyTooLargeError extends Error {
  readonly code = 'body-too-large';
  constructor(readonly limit: number) {
    super(`Response body exceeds ${Math.round(limit / 1024 / 1024)} MB`);
    this.name = 'BodyTooLargeError';
  }
}

/** The most a page body may be: larger answers are not HTML anyone ranks */
export const MAX_PAGE_BYTES = 10 * 1024 * 1024;

/** The sitemap protocol's own size limit for one file, uncompressed */
export const MAX_SITEMAP_BYTES = 50 * 1024 * 1024;

/**
 * Read a response body as bytes, stopping at `maxBytes`.
 *
 * Reading `response.text()` buffers whatever the server sends, so one huge
 * or endless response could exhaust memory before any timeout fired.
 *
 * @throws BodyReadError when the body breaks off or cannot be unpacked; a
 *         cancelled or timed-out read rejects as the platform does
 */
export async function readBodyCapped(response: Response, maxBytes: number): Promise<Uint8Array> {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel().catch(() => {});
    throw new BodyTooLargeError(maxBytes);
  }
  if (!response.body) return new Uint8Array(0);

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read().catch((error: unknown) => {
      const { name } = error as { name?: string };
      throw name === 'AbortError' || name === 'TimeoutError' ? error : bodyReadError(error, total, response.headers);
    });
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new BodyTooLargeError(maxBytes);
    }
    chunks.push(value);
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

/**
 * Read a response body as text, stopping at `maxBytes`.
 *
 * Decodes as UTF-8, exactly as `response.text()` does, so callers that
 * switch to it see the same text.
 */
export async function readTextCapped(response: Response, maxBytes: number): Promise<string> {
  return new TextDecoder('utf-8').decode(await readBodyCapped(response, maxBytes));
}

/** The size of a body after decompression, counted as it arrives and not kept; at most about `maxBytes`, where the download stops */
export async function countBodyBytes(response: Response, maxBytes: number): Promise<number> {
  if (!response.body) return 0;
  const reader = response.body.getReader();
  let total = 0;
  while (total <= maxBytes) {
    const { done, value } = await reader.read();
    if (done) return total;
    total += value.byteLength;
  }
  await reader.cancel().catch(() => {});
  return total;
}

/**
 * The first `maxBytes` of a body as text; the rest is never downloaded.
 *
 * For callers that only look at the start of a response, where a long body
 * is not an error, just more than they need.
 */
export async function readTextPrefix(response: Response, maxBytes: number): Promise<string> {
  return new TextDecoder('utf-8').decode(await readBytesPrefix(response, maxBytes));
}

/** The first `maxBytes` of a body; the rest is never downloaded. */
export async function readBytesPrefix(response: Response, maxBytes: number): Promise<Uint8Array> {
  if (!response.body) return new Uint8Array(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (total < maxBytes) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
  }
  await reader.cancel().catch(() => {});
  const body = new Uint8Array(Math.min(total, maxBytes));
  let offset = 0;
  for (const chunk of chunks) {
    const room = body.length - offset;
    if (room <= 0) break;
    body.set(chunk.subarray(0, room), offset);
    offset += Math.min(chunk.byteLength, room);
  }
  return body;
}
