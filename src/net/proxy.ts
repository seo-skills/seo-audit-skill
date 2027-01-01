/**
 * `HTTPS_PROXY`, `HTTP_PROXY`, `ALL_PROXY` and `NO_PROXY`: which requests
 * leave through a proxy, and how.
 *
 * With none of them set nothing here runs, and every request goes out as it
 * always did. With one set, an `https:` URL is asked through a CONNECT tunnel
 * (the TLS connection is still ours, end to end) and an `http:` URL by handing
 * the proxy the whole address, as browsers and curl do.
 *
 * This machine's own addresses never go through a proxy: `localhost`, or a
 * name such as `shop.test` that a run found to be this machine, would be the
 * proxy's own there.
 *
 * What the private-address guard (`policy.ts`) means here: the proxy resolves
 * the name, so the guard cannot see where a proxied name leads and refuses
 * only addresses written as IP literals. What a name may reach is the proxy's
 * to decide. A URL that `NO_PROXY` names is requested directly, under the
 * whole guard.
 */
import * as http from 'node:http';
import * as https from 'node:https';
import { connect as connectTcp, isIP, type Socket } from 'node:net';
import { connect as connectTls } from 'node:tls';
import { Agent, ProxyAgent, buildConnector, type Dispatcher } from 'undici';
import { AuditError } from '../shared/errors.js';
import { cidrRange } from './address.js';
import { pinKey, type NetPolicy } from './policy.js';

/** The proxies the environment names, and what goes around them */
export interface ProxySettings {
  /** For `http:` URLs: `HTTP_PROXY`, else `ALL_PROXY` */
  http: URL | null;
  /**
   * For `https:` URLs: `HTTPS_PROXY`, else `ALL_PROXY` as curl has it, else
   * `HTTP_PROXY` when only that is set, as npm and the update check do
   */
  https: URL | null;
  bypass: BypassEntry[];
}

interface BypassEntry {
  /** Lower case, without a leading `.` or `*.`; matches the host and everything under it. A range as it was written */
  host: string;
  /** Only this port, when given */
  port?: string;
  /**
   * For a range, `10.0.0.0/8` or `fd00::/8`: whether an address is in it. It
   * covers hosts written as addresses, as in curl; a name is not looked up
   * to see where it leads.
   */
  includes?: (ip: string) => boolean;
}

const NAMES = ['http_proxy', 'HTTP_PROXY', 'https_proxy', 'HTTPS_PROXY', 'all_proxy', 'ALL_PROXY'] as const;
const SCHEMES = ['http:', 'https:', 'socks5:', 'socks:'];

function parseProxy(...values: Array<string | undefined>): URL | null {
  const value = values.map((one) => one?.trim()).find(Boolean);
  if (!value) return null;
  try {
    // `proxy.example:3128` is a common way to write it, and an http proxy
    const url = new URL(value.includes('://') ? value : `http://${value}`);
    if (SCHEMES.includes(url.protocol) && url.hostname) return url;
  } catch {
    // Named below, without its value: it may hold a password
  }
  throw new AuditError('config', 'HTTPS_PROXY, HTTP_PROXY or ALL_PROXY is not a proxy address: write it as http://host:port', { hint: 'Correct the variable, or unset it to connect directly.' });
}

function parseBypass(value: string): BypassEntry[] | 'all' {
  const entries = value.split(/[,\s]+/).filter(Boolean);
  if (entries.includes('*')) return 'all';
  return entries.map((entry) => {
    const includes = cidrRange(entry);
    if (includes) return { host: entry.toLowerCase(), includes };
    const [, host, port] = /^(\[[^\]]*\]|[^:]*|.*:.*:.*?)(?::(\d+))?$/.exec(entry) ?? [entry, entry];
    return { host: pinKey(host!.replace(/^\*?\./, '')), ...(port && { port }) };
  });
}

let parsed: { key: string; settings: ProxySettings | null } | undefined;

/**
 * The proxies in force, or null when the environment names none (or `NO_PROXY`
 * is `*`). The lower-case names win, as they do for curl.
 *
 * @throws AuditError `config` when a variable is set to something that is not a proxy address
 */
export function proxySettings(env: NodeJS.ProcessEnv = process.env): ProxySettings | null {
  if (!NAMES.some((name) => env[name])) return null;
  const noProxy = env['no_proxy'] ?? env['NO_PROXY'] ?? '';
  const key = JSON.stringify([...NAMES.map((name) => env[name]), noProxy]);
  if (parsed?.key === key) return parsed.settings;
  const allProxy = parseProxy(env['all_proxy'], env['ALL_PROXY']);
  const ownHttpProxy = parseProxy(env['http_proxy'], env['HTTP_PROXY']);
  const httpProxy = ownHttpProxy ?? allProxy;
  const httpsProxy = parseProxy(env['https_proxy'], env['HTTPS_PROXY']) ?? allProxy ?? ownHttpProxy;
  const bypass = parseBypass(noProxy);
  const settings = bypass === 'all' || (!httpProxy && !httpsProxy) ? null : { http: httpProxy, https: httpsProxy, bypass };
  parsed = { key, settings };
  return settings;
}

const isLoopback = (address: string) => /^127\.|^0\.0\.0\.0$|^::1?$/.test(address);

/** Whether a host is this machine, by its name or by what the run found it resolves to */
function isThisMachine(host: string, policy: NetPolicy | undefined): boolean {
  if (host === 'localhost' || host.endsWith('.localhost') || (isIP(host) !== 0 && isLoopback(host))) return true;
  const pinned = policy?.pinnedHosts?.get(host);
  return pinned !== undefined && pinned.length > 0 && pinned.every(isLoopback);
}

const portOf = (url: URL): string => url.port || (url.protocol === 'https:' ? '443' : '80');

/** The proxy a request for `url` goes through under `policy`, or null when it goes out directly */
export function proxyFor(url: URL, settings: ProxySettings | null, policy?: NetPolicy): URL | null {
  if (!settings) return null;
  const proxy = url.protocol === 'https:' ? settings.https : settings.http;
  if (!proxy) return null;
  const host = pinKey(url.hostname);
  if (isThisMachine(host, policy)) return null;
  const direct = settings.bypass.some((entry) =>
    entry.includes ? entry.includes(host) : (entry.port === undefined || entry.port === portOf(url)) && (host === entry.host || host.endsWith(`.${entry.host}`))
  );
  return direct ? null : proxy;
}

/** `proxy.example:3128`: what may be shown of a proxy, never its user or password */
export const proxyLabel = (proxy: URL): string => proxy.host || proxy.hostname;

/** The `Proxy-Authorization` header for a proxy written as `http://user:password@host` */
export function authorization(proxy: URL): Record<string, string> {
  if (!proxy.username && !proxy.password) return {};
  const user = `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`;
  return { 'proxy-authorization': `Basic ${Buffer.from(user).toString('base64')}` };
}

/**
 * How many bytes of response headers are read: what browsers read. Node's own
 * limit is 16 KB, and a page with a long Content-Security-Policy and Link
 * header sends more, so a page every visitor sees was reported as failing.
 */
export const MAX_RESPONSE_HEADER_BYTES = 256 * 1024;

/** One agent per proxy, kept for the life of the process: a machine has one or two */
const tunnels = new Map<string, Dispatcher>();
/** How long a proxy may take to open a tunnel: what a connection may take directly */
const TUNNEL_TIMEOUT_MS = 10_000;
/** Connections to the proxies themselves, for `http:` URLs */
let forwarder: Agent | undefined;

/**
 * An agent whose connections run through `proxy`. Our own CONNECT rather than
 * undici's `ProxyAgent`, whose refused tunnel reaches `fetch` as an aborted
 * request that says nothing of a proxy; that one is used for SOCKS.
 */
function tunnelThrough(proxy: URL): Dispatcher {
  let agent = tunnels.get(proxy.href);
  if (!agent) {
    agent = proxy.protocol.startsWith('socks') ? new ProxyAgent({ uri: proxy.href, maxHeaderSize: MAX_RESPONSE_HEADER_BYTES }) : new Agent({ connect: tunnelConnector(proxy), maxHeaderSize: MAX_RESPONSE_HEADER_BYTES });
    tunnels.set(proxy.href, agent);
  }
  return agent;
}

function tunnelConnector(proxy: URL): buildConnector.connector {
  const handshake = buildConnector({});
  return (options, callback) => {
    const opening = new AbortController();
    const timer = setTimeout(() => opening.abort(), TUNNEL_TIMEOUT_MS);
    openTunnel(proxy, `${options.hostname}:${options.port || '443'}`, opening.signal)
      .finally(() => clearTimeout(timer))
      .then(
        (socket) => handshake({ ...options, httpSocket: socket }, callback),
        (error: Error) => callback(error, null)
      );
  };
}

/** Dispatch a request through `proxy` */
export function dispatchThrough(proxy: URL, options: Dispatcher.DispatchOptions, handler: Dispatcher.DispatchHandler): boolean {
  const origin = new URL(String(options.origin));
  if (origin.protocol === 'https:' || proxy.protocol.startsWith('socks')) return tunnelThrough(proxy).dispatch(options, handler);
  forwarder ??= new Agent({ maxHeaderSize: MAX_RESPONSE_HEADER_BYTES });
  return forwarder.dispatch(
    {
      ...options,
      origin: proxy.origin,
      path: `${origin.origin}${options.path}`,
      headers: { host: origin.host, ...headerRecord(options.headers), ...authorization(proxy) },
    },
    handler
  );
}

/** Request headers in any of the shapes undici takes, as one object */
function headerRecord(headers: Dispatcher.DispatchOptions['headers']): Record<string, string | string[] | undefined> {
  if (!headers) return {};
  if (!Array.isArray(headers) && !(Symbol.iterator in headers)) return headers as Record<string, string>;
  const list = [...(headers as Iterable<unknown>)];
  if (list.every((one) => Array.isArray(one))) return Object.fromEntries(list as Array<[string, string]>);
  const record: Record<string, string> = {};
  for (let i = 0; i < list.length; i += 2) record[String(list[i])] = String(list[i + 1]);
  return record;
}

/** A proxy that did not open the tunnel it was asked for */
export class ProxyTunnelError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'ProxyTunnelError';
  }
}

/**
 * A connection to `host:port` through a proxy, ready for a TLS handshake.
 */
export function openTunnel(proxy: URL, target: string, signal: AbortSignal): Promise<Socket> {
  const failed = (why: string) => new ProxyTunnelError(`The proxy ${proxyLabel(proxy)} did not open a connection to ${target}: ${why}`);
  if (proxy.protocol.startsWith('socks')) return openSocksTunnel(proxy, target, signal, failed);
  const refused = ({ statusCode }: http.IncomingMessage) =>
    statusCode === 407 ? new ProxyTunnelError(`The proxy ${proxyLabel(proxy)} asks for a user name and password (407)`) : failed(`it answered ${statusCode}`);
  return new Promise((resolve, reject) => {
    const request = (proxy.protocol === 'https:' ? https : http).request({
      host: pinKey(proxy.hostname),
      port: portOf(proxy),
      method: 'CONNECT',
      path: target,
      headers: { host: target, ...authorization(proxy) },
      agent: false,
      signal,
    });
    request.once('connect', (response, socket, head) => {
      if (response.statusCode !== 200) {
        socket.destroy();
        return reject(refused(response));
      }
      if (head.length > 0) socket.unshift(head);
      resolve(socket);
    });
    // Anything but a CONNECT answer: not a proxy, or one that refuses with a page
    request.once('response', (response) => {
      response.destroy();
      reject(refused(response));
    });
    request.once('error', (error) => reject(unreachable(proxy, error)));
    request.end();
  });
}

const unreachable = (proxy: URL, error: Error) => new ProxyTunnelError(`Could not connect to the proxy ${proxyLabel(proxy)}: ${reasonOf(error)}`, { cause: error });

/**
 * A connection to the proxy itself, for an `http:` request that is handed to
 * it whole. Not for a SOCKS proxy, which only tunnels.
 */
export function openProxyConnection(proxy: URL, signal: AbortSignal): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const to = { host: pinKey(proxy.hostname), port: Number(portOf(proxy)), signal };
    const socket: Socket = proxy.protocol === 'https:' ? connectTls({ ...to, servername: isIP(to.host) ? '' : to.host }) : connectTcp(to);
    socket.once(proxy.protocol === 'https:' ? 'secureConnect' : 'connect', () => resolve(socket));
    socket.once('error', (error) => reject(unreachable(proxy, error)));
  });
}

/** Why a SOCKS5 proxy said no, by its reply code (RFC 1928) */
const SOCKS_REPLIES = ['', 'the proxy failed', 'its rules do not allow it', 'the network is unreachable', 'the host is unreachable', 'the connection was refused', 'it took too long', 'the command is not supported', 'the address type is not supported'];

/**
 * CONNECT through a SOCKS5 proxy (RFC 1928, with the user name and password of
 * RFC 1929 when the proxy address has them). A name is sent as a name: the
 * proxy resolves it, as an HTTP proxy does.
 */
function openSocksTunnel(proxy: URL, target: string, signal: AbortSignal, failed: (why: string) => Error): Promise<Socket> {
  const at = target.lastIndexOf(':');
  const host = pinKey(target.slice(0, at));
  const port = Number(target.slice(at + 1));
  return new Promise((resolve, reject) => {
    const socket = connectTcp({ host: pinKey(proxy.hostname), port: Number(proxy.port || 1080), signal });
    const give = (error: Error) => {
      socket.destroy();
      reject(error);
    };
    socket.once('error', (error) => give(unreachable(proxy, error)));
    socket.once('close', () => give(failed('it closed the connection')));
    /** The next `length` bytes; the socket stays paused, so what follows them waits for whoever takes it over */
    const take = (length: number) =>
      new Promise<Buffer>((done) => {
        const read = () => {
          const bytes = socket.read(length) as Buffer | null;
          if (!bytes) return;
          socket.off('readable', read);
          done(bytes);
        };
        socket.on('readable', read);
        read();
      });
    const user = Buffer.from(decodeURIComponent(proxy.username));
    const password = Buffer.from(decodeURIComponent(proxy.password));
    const name = Buffer.from(host);
    const address = isIP(host) === 4 ? Buffer.from([1, ...host.split('.').map(Number)]) : Buffer.from([3, name.length, ...name]);
    (async () => {
      socket.write(Buffer.from(user.length > 0 ? [5, 2, 0, 2] : [5, 1, 0]));
      const [, method] = await take(2);
      if (method === 2) {
        socket.write(Buffer.from([1, user.length, ...user, password.length, ...password]));
        if ((await take(2))[1] !== 0) return give(new ProxyTunnelError(`The proxy ${proxyLabel(proxy)} did not accept the user name and password`));
      } else if (method !== 0) {
        return give(new ProxyTunnelError(`The proxy ${proxyLabel(proxy)} asks for a user name and password`));
      }
      socket.write(Buffer.concat([Buffer.from([5, 1, 0]), address, Buffer.from([port >> 8, port & 0xff])]));
      const [, reply, , bound] = await take(4);
      if (reply !== 0) return give(failed(SOCKS_REPLIES[reply!] || `it answered ${reply}`));
      // The address the proxy connected from, which nothing here reads
      await take((bound === 1 ? 4 : bound === 4 ? 16 : (await take(1))[0]!) + 2);
      socket.removeAllListeners('error');
      socket.removeAllListeners('close');
      resolve(socket);
    })().catch(give);
  });
}

/** What went wrong connecting; a name with several addresses fails with one error for each, and no message of its own */
const reasonOf = (error: Error): string => error.message || ((error as AggregateError).errors?.at(-1) as Error | undefined)?.message || 'no connection';

/**
 * The proxy a failed request never got past, or null when the failure is the
 * site's or no proxy is set. `cause` is what `fetch` gave as the cause.
 */
export function proxyFailure(cause: unknown): string | null {
  if (cause instanceof ProxyTunnelError) return cause.message;
  let settings: ProxySettings | null;
  try {
    settings = proxySettings();
  } catch {
    return null;
  }
  if (!settings || !(cause instanceof Error)) return null;
  const proxies = [settings.https, settings.http].filter((one): one is URL => one !== null);
  const each = [cause, ...((cause as AggregateError).errors ?? [])] as Array<NodeJS.ErrnoException & { port?: number; hostname?: string }>;
  const reached = proxies.find((proxy) => each.some((one) => one.hostname === proxy.hostname || (one.syscall === 'connect' && String(one.port) === portOf(proxy))));
  return reached ? `Could not connect to the proxy ${proxyLabel(reached)}: ${reasonOf(cause)}` : null;
}

/**
 * The proxy for one page's browser render, as Playwright takes it. A browser
 * tab has one proxy, so when `http:` and `https:` have different ones it is
 * that of the page's own scheme.
 */
export function browserProxy(
  pageUrl: string,
  settings: ProxySettings | null,
  policy?: NetPolicy
): { server: string; bypass: string; username?: string; password?: string } | undefined {
  if (!settings) return undefined;
  const page = new URL(pageUrl);
  const proxy = (page.protocol === 'https:' ? settings.https : settings.http) ?? settings.https;
  if (!proxy) return undefined;
  return {
    server: `${proxy.protocol === 'socks:' ? 'socks5:' : proxy.protocol}//${proxy.host}`,
    bypass: browserBypass(settings, policy).join(','),
    ...(proxy.username && { username: decodeURIComponent(proxy.username), password: decodeURIComponent(proxy.password) }),
  };
}

/** What Chromium asks directly: the same hosts {@link proxyFor} does, in its own notation */
export function browserBypass(settings: ProxySettings, policy?: NetPolicy): string[] {
  const port = (entry: BypassEntry) => (entry.port ? `:${entry.port}` : '');
  const host = (name: string) => (isIP(name) === 6 ? `[${name}]` : name);
  return [
    'localhost',
    '*.localhost',
    '127.0.0.0/8',
    '0.0.0.0',
    '[::1]',
    ...[...(policy?.pinnedHosts?.keys() ?? [])].filter((name) => isThisMachine(name, policy)).map(host),
    ...settings.bypass.flatMap((entry) =>
      // Chromium reads a range as it is written
      entry.includes || isIP(entry.host) ? [`${host(entry.host)}${port(entry)}`] : [`${entry.host}${port(entry)}`, `*.${entry.host}${port(entry)}`]
    ),
    // Only `HTTPS_PROXY` is set: http pages and files are asked directly
    ...(settings.http ? [] : ['http://*']),
  ];
}
