/**
 * Which destinations an audit run may reach.
 *
 * The policy travels with the run through AsyncLocalStorage rather than
 * through every function signature: a rule ten calls deep makes its request
 * under the policy of the audit that called it, and two runs in one process
 * (`serve`, the desktop app, MCP) never see each other's.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { isBlockedAddress } from './address.js';

/** What answers a run's requests in place of the network: a `ReplaySession` of `replay.ts` */
export interface RecordedAnswers {
  fetch(input: string | URL, init?: RequestInit): Promise<Response>;
}

export interface NetPolicy {
  /** Refuse connections to loopback, private, link-local and similar addresses */
  blockPrivate: boolean;
  /**
   * `host:port` pairs reachable even when `blockPrivate` is on, each as
   * {@link hostPortKey} writes it. {@link policyForTarget} takes them as a
   * person writes them.
   */
  allowHosts: ReadonlySet<string>;
  /**
   * Hostnames reachable on private addresses, each only at the addresses it
   * resolved to when the run started. Auto mode pins a local or intranet
   * target this way, so a later DNS answer cannot move it elsewhere.
   *
   * A pin holds on every port, not only the ports the entry redirects used.
   * A dev site calls an API, loads images and opens its reload socket on
   * other ports of the same machine. Tried with the pin held to the entry
   * port (2026-12-27, a page on one port with a link, an image and a `fetch`
   * to another): `images-broken` and `links-external-valid` could not be
   * measured, the image left `perf-asset-cache-policy`, and under the render
   * guard the page's API call was not made, so the render saw "could not
   * load" where the list was. The address is the user's own machine, which
   * they asked to have audited.
   */
  pinnedHosts?: ReadonlyMap<string, readonly string[]>;
  /**
   * Put this policy in front of a browser render too (`render-guard.ts`): the
   * browser connects through a guard that opens each connection under the
   * policy. Without it a render's browser connects by itself, as it always
   * did. Set for a strict run, and for any blocking run when
   * `SEOMATOR_RENDER_GUARD` asks for it; see {@link policyForTarget}.
   */
  guardRenders?: boolean;
  /**
   * Answer the run's requests from recordings instead of the network
   * (developer tooling; see `replay.ts`). Set by the Auditor only.
   */
  replay?: RecordedAnswers;
}

/** A policy that lets every request through */
export const OPEN_POLICY: NetPolicy = { blockPrivate: false, allowHosts: new Set() };

const scope = new AsyncLocalStorage<NetPolicy>();

/** Run `fn`, and every request it makes, under `policy` */
export function runWithNetPolicy<T>(policy: NetPolicy, fn: () => T): T {
  return scope.run(policy, fn);
}

/** The policy of the run this code belongs to; open outside any run */
export function currentNetPolicy(): NetPolicy {
  return scope.getStore() ?? OPEN_POLICY;
}

/** True when every address `hostname` resolves to is public */
export async function resolvesPublic(hostname: string): Promise<boolean> {
  const bare = hostname.replace(/^\[|\]$/g, '');
  if (isIP(bare)) return !isBlockedAddress(bare);
  try {
    const addresses = await lookup(bare, { all: true, verbatim: true });
    return addresses.length > 0 && addresses.every((a) => !isBlockedAddress(a.address));
  } catch {
    // Unresolvable: the audit itself will report that. Nothing private to protect.
    return true;
  }
}

/** A hostname as a pin key: lower case, an IPv6 literal without brackets */
export function pinKey(hostname: string): string {
  return hostname.replace(/^\[|\]$/g, '').toLowerCase();
}

/**
 * `host:port` as an allow-list entry is kept and looked up: the host in lower
 * case, an address in the one spelling a URL gives it, and an IPv6 address
 * without brackets. `[::1]`, `::1` and `0:0:0:0:0:0:0:1` are one host, and so
 * are `127.0.0.1` and `0x7f.1`.
 */
export function hostPortKey(host: string, port: string | number): string {
  const bare = pinKey(host);
  let name = bare;
  try {
    name = pinKey(new URL(`http://${bare.includes(':') ? `[${bare}]` : bare}/`).hostname);
  } catch {
    // Not a host a URL can have: kept as written, and matches nothing
  }
  return `${name}:${port}`;
}

/**
 * An allow-list entry as a person writes it, `localhost:3000` or `[::1]:3000`,
 * as its key; null when it is not a host and a port. An IPv6 address may come
 * without brackets: the port is what follows the last colon.
 */
export function allowHostKey(entry: string): string | null {
  const match = /^(.+):(\d{1,5})$/.exec(entry.trim());
  if (!match || Number(match[2]) > 65535 || /[\s/@]/.test(match[1]!)) return null;
  return hostPortKey(match[1]!, Number(match[2]));
}

/**
 * The addresses `hostname` resolves to, when every one of them is private.
 *
 * The test that lets a private target through, so it fails closed: a mixed
 * answer (one public address, one private) or a failed lookup is not a
 * private target, and returns null.
 */
export async function privateAddressesOf(hostname: string): Promise<string[] | null> {
  const bare = pinKey(hostname);
  if (isIP(bare)) return isBlockedAddress(bare) ? [bare] : null;
  try {
    const addresses = (await lookup(bare, { all: true, verbatim: true })).map((a) => a.address);
    return addresses.length > 0 && addresses.every((address) => isBlockedAddress(address)) ? addresses : null;
  } catch {
    return null;
  }
}

/**
 * How an audit run treats private destinations.
 *
 * - `auto` (CLI, dashboard, desktop): private destinations are blocked,
 *   so a page cannot point the audit at your router or a cloud metadata
 *   endpoint. The one exception is a target that resolves *only* to private
 *   addresses (a local dev server, an intranet site): that hostname is let
 *   through, pinned to the addresses it resolved to at the start, so a DNS
 *   answer that changes mid-run (rebinding) cannot open the guard. Other
 *   private hosts stay blocked, and a target whose DNS answer mixes public
 *   and private addresses stays blocked.
 * - `strict` (MCP without `--allow-private`): private destinations are
 *   blocked for every request, the target included.
 * - `open`: nothing is blocked.
 *
 * A browser render is under the policy in `strict` mode, and in `auto` mode
 * when `SEOMATOR_RENDER_GUARD=1` is set. It is not on by itself in `auto`
 * mode because the guard is a proxy, and HTTP/3 does not pass one: a site
 * whose DNS record offers HTTP/3 is then rendered over HTTP/2, one round trip
 * later to its first byte, and the Core Web Vitals of an audit would shift.
 * To make it the default for every run, return true from
 * {@link renderGuardRequested}.
 */
export type NetMode = 'auto' | 'strict' | 'open';

/** Whether `SEOMATOR_RENDER_GUARD` asks for browser renders under the policy in `auto` mode: `1` or `true` */
export function renderGuardRequested(env: NodeJS.ProcessEnv = process.env): boolean {
  return /^(1|true)$/i.test(env['SEOMATOR_RENDER_GUARD']?.trim() ?? '');
}

/** Build the policy for a run against `targetUrl` */
export async function policyForTarget(
  targetUrl: string,
  mode: NetMode,
  allowHosts: Iterable<string> = []
): Promise<NetPolicy> {
  // An entry that is no host and port matches nothing, as before
  const allow = new Set([...allowHosts].map((entry) => allowHostKey(entry) ?? entry));
  if (mode === 'open') return { blockPrivate: false, allowHosts: allow };
  if (mode === 'strict') return { blockPrivate: true, allowHosts: allow, guardRenders: true };
  const hostname = new URL(targetUrl).hostname;
  const pinned = await privateAddressesOf(hostname);
  return {
    blockPrivate: true,
    allowHosts: allow,
    ...(renderGuardRequested() && { guardRenders: true }),
    ...(pinned && { pinnedHosts: new Map([[pinKey(hostname), pinned]]) }),
  };
}
