/**
 * The run's network policy, in front of a browser render.
 *
 * A browser loads a page's scripts, frames, workers and sockets through its
 * own network stack, where `netFetch` sees nothing. So under a blocking policy
 * that covers renders (`NetPolicy.guardRenders`: every MCP run without
 * `--allow-private`, and other runs with `SEOMATOR_RENDER_GUARD=1`) the
 * render's browser is given a proxy on this machine, open for as long as the
 * render, and every connection the browser wants is opened here instead:
 *
 * - the name is resolved here, once per render, checked as `netFetch` checks
 *   it (`lookupUnder`), and the socket is opened to the address that was
 *   checked. The browser never resolves a name, so a DNS answer that changes
 *   between check and connect (rebinding) has nothing to change;
 * - a redirect is a new request, and so are a frame's, a worker's and a
 *   service worker's, `fetch`, XHR, EventSource, a preconnect and a WebSocket:
 *   all of them reach the proxy, whoever in the page asked;
 * - nothing is bypassed, loopback included, so `localhost` is reachable only
 *   where the policy pins or allows it.
 *
 * An `https:` or WebSocket connection is a CONNECT tunnel: TLS and HTTP/2 stay
 * between the browser and the site. An `http:` request is passed on byte for
 * byte, with the request line a direct request would have had; no response is
 * ever parsed here. HTTP/3 does not pass a proxy, so a guarded render uses
 * HTTP/2 where it could have used HTTP/3, and a WebTransport session, which
 * is HTTP/3 only, is not opened at all: the browser refuses it by itself.
 *
 * With `HTTPS_PROXY` or `HTTP_PROXY` set, the connection is asked of that
 * proxy from here (`proxy.ts`), with the guard a proxied request has: a
 * private address written as an IP literal is refused, a name is the proxy's
 * to resolve.
 *
 * What the browser can send without a proxy is turned off where the render
 * starts the browser: WebRTC's UDP (see `GUARDED_BROWSER_ARGS`).
 *
 * Measured on 2026-12-27 against the same pages without the guard, seven
 * renders each, median TTFB: a local page over HTTP/1.1 1 ms without and 2 ms
 * with; a page over HTTP/2 (en.wikipedia.org) 320 ms and 316 ms; a page whose
 * DNS record offers HTTP/3 (example.com, 72 ms away) 199 ms and 278 ms, the
 * round trip HTTP/3 saves, with LCP later by as much. That last one is why
 * the guard is not on by itself outside MCP.
 */
import { type LookupAddress } from 'node:dns';
import { connect, createServer, isIP, type Server, type Socket } from 'node:net';
import { findPrivateAddressError } from './address.js';
import { lookupUnder, pinnedLookup, refusePrivateLiteral } from './fetch.js';
import { pinKey, type NetPolicy } from './policy.js';
import { authorization, openProxyConnection, openTunnel, proxyFor, proxySettings, ProxyTunnelError } from './proxy.js';

/** Why the guard opened no connection for a request */
export type GuardRefusal =
  /** The policy refuses the address */
  | { kind: 'private-address'; host: string; address: string }
  /** The host could not be reached; `error` is what a browser calls it, `net::ERR_NAME_NOT_RESOLVED` */
  | { kind: 'unreachable'; error: string };

export interface RenderGuard {
  /** The proxy a browser is pointed at: `http://127.0.0.1:<port>` */
  readonly server: string;
  /** Why no connection was opened to the host of `url`, when one was asked for and was not */
  refusalOf(url: string): GuardRefusal | undefined;
  /** Stop listening and end every connection */
  close(): void;
}

/**
 * The browser's proxy bypass list under the guard: nothing, and not the
 * loopback addresses Chromium leaves out of a proxy by itself.
 */
export const GUARD_BYPASS = '<-loopback>';

/**
 * Chromium switches for a browser whose renders may be guarded. WebRTC sends
 * UDP to any address a page names as a STUN or TURN server, around every
 * proxy; this keeps it to what a proxy carries.
 */
export const GUARDED_BROWSER_ARGS = ['--force-webrtc-ip-handling-policy=disable_non_proxied_udp', '--webrtc-ip-handling-policy=disable_non_proxied_udp'];

/** A request head larger than this is no browser's */
const MAX_HEAD_BYTES = 256 * 1024;

/** What a browser calls a connection that did not open */
const BROWSER_ERRORS: Record<string, string> = {
  ENOTFOUND: 'net::ERR_NAME_NOT_RESOLVED',
  EAI_AGAIN: 'net::ERR_NAME_NOT_RESOLVED',
  ECONNREFUSED: 'net::ERR_CONNECTION_REFUSED',
  ECONNRESET: 'net::ERR_CONNECTION_RESET',
  ETIMEDOUT: 'net::ERR_CONNECTION_TIMED_OUT',
  EHOSTUNREACH: 'net::ERR_ADDRESS_UNREACHABLE',
  ENETUNREACH: 'net::ERR_ADDRESS_UNREACHABLE',
  EADDRNOTAVAIL: 'net::ERR_ADDRESS_UNREACHABLE',
};

function browserError(error: unknown): string {
  const each = [error, ...((error as AggregateError).errors ?? [])] as NodeJS.ErrnoException[];
  const code = each.map((one) => one?.code).find((one) => one !== undefined && one in BROWSER_ERRORS);
  return code ? BROWSER_ERRORS[code]! : 'net::ERR_CONNECTION_FAILED';
}

/** `host:port` as the refusals are kept: lower case, an IPv6 literal without brackets */
const keyOf = (host: string, port: string): string => `${pinKey(host)}:${port}`;

const DEFAULT_PORTS: Record<string, string> = { 'http:': '80', 'ws:': '80', 'https:': '443', 'wss:': '443' };

/** `host:port` of a CONNECT target; an IPv6 literal comes in brackets */
function splitTarget(target: string): { host: string; port: string } | null {
  const match = /^(\[[^\]]+\]|[^:]+):(\d+)$/.exec(target);
  return match ? { host: match[1]!, port: match[2]! } : null;
}

/** Whether a render under `policy` goes through the guard */
export const guardsRenders = (policy: NetPolicy): boolean => policy.blockPrivate && policy.guardRenders === true;

/**
 * Open the guard for one render under `policy`, or null when the policy
 * blocks nothing or does not cover renders (`NetPolicy.guardRenders`), and
 * the browser connects by itself.
 */
export async function openRenderGuard(policy: NetPolicy): Promise<RenderGuard | null> {
  if (!guardsRenders(policy)) return null;
  const guard = new Guard(policy);
  await guard.listen();
  return guard;
}

class Guard implements RenderGuard {
  server = '';
  private readonly listener: Server;
  private readonly sockets = new Set<Socket>();
  private readonly refusals = new Map<string, GuardRefusal>();
  /** Each name's checked addresses, asked once: the render sees one answer */
  private readonly resolved = new Map<string, Promise<LookupAddress[]>>();
  private readonly closing = new AbortController();

  constructor(private readonly policy: NetPolicy) {
    this.listener = createServer((client) => this.serve(client));
  }

  listen(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.listener.once('error', reject);
      this.listener.listen(0, '127.0.0.1', () => {
        const { port } = this.listener.address() as { port: number };
        this.server = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  }

  refusalOf(url: string): GuardRefusal | undefined {
    try {
      const { protocol, hostname, port } = new URL(url);
      const known = port || DEFAULT_PORTS[protocol];
      return known ? this.refusals.get(keyOf(hostname, known)) : undefined;
    } catch {
      return undefined;
    }
  }

  close(): void {
    this.closing.abort();
    this.listener.close();
    for (const socket of this.sockets) socket.destroy();
  }

  private track<T extends Socket>(socket: T): T {
    this.sockets.add(socket);
    // As a browser's own sockets are: a small write held back for the answer
    // to the one before it (Nagle) costs a round trip in every handshake
    socket.setNoDelay(true);
    socket.on('error', () => {});
    socket.once('close', () => this.sockets.delete(socket));
    return socket;
  }

  /**
   * A connection to `host:port`, under the policy.
   *
   * @param whole - For an `http:` request: an HTTP proxy is handed the whole
   *   request, so the connection may be to the proxy itself (`toProxy`)
   * @throws PrivateAddressError, or whatever kept the connection from opening
   */
  private async open(host: string, port: string, whole: boolean): Promise<{ socket: Socket; toProxy?: URL }> {
    const url = new URL(`${whole ? 'http' : 'https'}://${host}:${port}/`);
    const proxy = proxyFor(url, proxySettings(), this.policy);
    if (proxy) {
      refusePrivateLiteral(this.policy, url);
      if (whole && !proxy.protocol.startsWith('socks')) return { socket: await openProxyConnection(proxy, this.closing.signal), toProxy: proxy };
      return { socket: await openTunnel(proxy, `${host}:${port}`, this.closing.signal) };
    }
    const bare = pinKey(host);
    // Throws for an IP literal the policy refuses; no resolver ever sees one
    const lookup = lookupUnder(this.policy, host, port);
    const addresses = isIP(bare) ? null : await this.addressesOf(bare, port, lookup);
    return new Promise((resolve, reject) => {
      const socket = connect({
        host: bare,
        port: Number(port),
        ...(addresses && { lookup: pinnedLookup(addresses.map((one) => one.address)) as never }),
        signal: this.closing.signal,
      });
      socket.once('connect', () => resolve({ socket }));
      socket.once('error', reject);
    });
  }

  private addressesOf(name: string, port: string, lookup: ReturnType<typeof lookupUnder>): Promise<LookupAddress[]> {
    const key = `${name}:${port}`;
    let answer = this.resolved.get(key);
    if (!answer) {
      // A browser takes every name under `localhost` to this machine without asking (RFC 6761)
      const asked = name.endsWith('.localhost') ? 'localhost' : name;
      answer = new Promise((resolve, reject) => {
        lookup(asked, { all: true }, (error, list) => (error ? reject(error) : resolve(list as LookupAddress[])));
      });
      this.resolved.set(key, answer);
    }
    return answer;
  }

  /** `open`, with a connection that did not open remembered for the report */
  private async reach(host: string, port: string, whole: boolean): Promise<{ socket: Socket; toProxy?: URL }> {
    const key = keyOf(host, port);
    try {
      const opened = await this.open(host, port, whole);
      this.refusals.delete(key);
      this.track(opened.socket);
      return opened;
    } catch (error) {
      const refused = findPrivateAddressError(error);
      if (refused) this.refusals.set(key, { kind: 'private-address', host: pinKey(host), address: refused.address });
      // What a proxy of the user's said is the browser's own to report
      else if (!(error instanceof ProxyTunnelError)) this.refusals.set(key, { kind: 'unreachable', error: browserError(error) });
      throw error;
    }
  }

  /**
   * One connection from the browser: a CONNECT, after which bytes pass both
   * ways untouched, or `http:` requests one after another, which a browser may
   * address to different hosts on the same connection.
   */
  private serve(client: Socket): void {
    this.track(client);
    let pending: Buffer = Buffer.alloc(0);
    let upstream: Socket | undefined;
    let upstreamKey = '';
    /** The user's proxy, when `upstream` is a connection to it */
    let proxied: URL | undefined;
    /** Bytes of the request body still to pass on */
    let bodyLeft = 0;
    /** Past the point where requests are told apart: everything passes on */
    let tunnel = false;
    let opening = false;

    const attach = (socket: Socket, key: string): void => {
      if (upstream) {
        upstream.unpipe(client);
        upstream.destroy();
      }
      upstream = socket;
      upstreamKey = key;
      socket.pipe(client);
      socket.once('close', () => {
        if (upstream === socket) client.destroy();
      });
    };

    const pass = (bytes: Buffer): void => {
      if (upstream!.write(bytes)) return;
      client.pause();
      upstream!.once('drain', () => client.resume());
    };

    const head = async (text: string): Promise<void> => {
      const lines = text.split('\r\n');
      const [method, target] = lines[0]!.split(' ');
      if (!method || !target) throw new Error('not a request');

      if (method === 'CONNECT') {
        const to = splitTarget(target);
        if (!to) throw new Error('not a CONNECT target');
        let socket: Socket;
        try {
          ({ socket } = await this.reach(to.host, to.port, false));
        } catch {
          // An answer no browser reads as the site's: the request fails, and `refusalOf` says why
          client.end('HTTP/1.1 403 Forbidden\r\n\r\n');
          return;
        }
        client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        tunnel = true;
        return attach(socket, '');
      }

      const url = new URL(target);
      if (url.protocol !== 'http:') throw new Error('not an http: URL');
      const port = url.port || '80';
      const key = keyOf(url.hostname, port);
      if (!upstream || upstream.destroyed || upstreamKey !== key) {
        const opened = await this.reach(url.hostname, port, true);
        attach(opened.socket, key);
        proxied = opened.toProxy;
      }
      const headers = lines.slice(1, -2);
      const value = (name: string) => headers.find((line) => line.toLowerCase().startsWith(`${name}:`))?.slice(name.length + 1).trim();
      // No browser sends a chunked body over HTTP/1.1; one that did is passed
      // on to its end and nothing after it is read as a request
      if (value('transfer-encoding')) tunnel = true;
      else bodyLeft = Number(value('content-length') ?? 0) || 0;

      const sent = proxied
        ? // The user's proxy takes the request as the browser wrote it
          [lines[0]!, ...headers.filter((line) => !/^proxy-authorization:/i.test(line)), ...Object.entries(authorization(proxied)).map(([name, one]) => `${name}: ${one}`)]
        : // The site takes what a browser connected to it would have sent
          [
            `${method} ${target.replace(/^http:\/\/[^/?#]*/i, '').replace(/^(?=\?|$)/, '/')} ${lines[0]!.split(' ').slice(2).join(' ')}`,
            ...headers.filter((line) => !/^proxy-authorization:/i.test(line)).map((line) => line.replace(/^proxy-connection:/i, 'Connection:')),
          ];
      upstream!.write(`${sent.join('\r\n')}\r\n\r\n`, 'latin1');
    };

    const read = async (): Promise<void> => {
      if (opening) return;
      while (pending.length > 0) {
        if (tunnel) {
          pass(pending);
          pending = Buffer.alloc(0);
          return;
        }
        if (bodyLeft > 0) {
          const part = pending.subarray(0, bodyLeft);
          bodyLeft -= part.length;
          pending = pending.subarray(part.length);
          pass(part);
          continue;
        }
        const end = pending.indexOf('\r\n\r\n');
        if (end === -1) {
          if (pending.length > MAX_HEAD_BYTES) client.destroy();
          return;
        }
        const text = pending.subarray(0, end + 4).toString('latin1');
        pending = pending.subarray(end + 4);
        opening = true;
        client.pause();
        try {
          await head(text);
        } catch {
          // Closed without an answer: anything written here would be read as
          // the site's response. The request fails, and `refusalOf` says why
          client.destroy();
          return;
        } finally {
          opening = false;
        }
        client.resume();
      }
    };

    client.on('data', (chunk: Buffer) => {
      pending = pending.length > 0 ? Buffer.concat([pending, chunk]) : chunk;
      void read();
    });
    client.once('end', () => upstream?.end());
    client.once('close', () => upstream?.destroy());
  }
}
