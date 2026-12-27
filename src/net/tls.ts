/**
 * Reading a host's certificate and TLS version.
 *
 * `fetch` checks the certificate but never shows it, so the run opens one
 * connection of its own per host, completes the handshake, reads what the
 * server presented and closes it: no HTTP request is sent. It leaves the
 * machine under the run's network policy, through the same resolver as every
 * request (see `fetch.ts`), and through the same proxy when one is set
 * (`proxy.ts`).
 *
 * Asked through `UrlService.certificate()`, which reads each host once per
 * run inside the run's own request limits.
 */
import * as tls from 'node:tls';
import { isIP } from 'node:net';
import { lookupUnder, refusePrivateLiteral } from './fetch.js';
import { isPrivateAddressError } from './address.js';
import { openTunnel, proxyFor, proxySettings } from './proxy.js';
import { currentNetPolicy } from './policy.js';

/** What one handshake showed */
export interface TlsCertificate {
  /** The host it was read from, with the port when it is not 443 */
  host: string;
  /** When it was read, in ms since the epoch: days left are counted from here */
  checkedAt: number;
  /** Validity, in ms since the epoch */
  validFrom: number;
  validTo: number;
  /** Organization and name of the authority that signed it, as far as it gives them */
  issuer: { organization?: string; name?: string };
  /** The subject's common name; many certificates name their hosts in `altNames` only */
  subject: string | null;
  /** Subject alternative names: hosts as written, IP addresses bare */
  altNames: string[];
  /** Negotiated version as Node names it: `TLSv1.3`, `TLSv1.2`, `TLSv1.1`, `TLSv1` */
  protocol: string | null;
  /**
   * Why this machine does not trust the certificate for this host (an OpenSSL
   * or Node code), or null when it does. A page is fetched only over a trusted
   * connection, unless Node was told not to verify
   * (`NODE_TLS_REJECT_UNAUTHORIZED=0`) or the page came from a stored crawl.
   */
  untrusted: string | null;
}

/** Why a host's certificate could not be read */
export interface TlsUnreadable {
  host: string;
  checkedAt: number;
  failure: 'timeout' | 'dns' | 'refused' | 'network' | 'private-address' | 'replay-miss';
  message: string;
}

export type TlsReading = TlsCertificate | TlsUnreadable;

export function isTlsUnreadable(reading: TlsReading): reading is TlsUnreadable {
  return 'failure' in reading;
}

/** The reading's host for a URL: `example.com`, with the port when it is not 443 */
export function tlsHostOf(url: string): string {
  return new URL(url).host;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** A length of time in whole days, or in hours when it is under two days */
export function daysOrHours(ms: number): string {
  const [count, unit] = ms >= 2 * DAY ? [Math.floor(ms / DAY), 'day'] : [Math.floor(ms / HOUR), 'hour'];
  if (count === 0) return 'less than an hour';
  return `${count} ${unit}${count === 1 ? '' : 's'}`;
}

/** The UTC date of a time, `2027-03-12` */
export const dateOf = (time: number): string => new Date(time).toISOString().slice(0, 10);

/** A certificate as a sentence starts with it: its host and who issued it */
export function certificateName({ host, issuer }: TlsCertificate): string {
  return `The certificate of ${host} (issued by ${issuer.organization ?? issuer.name ?? 'an unnamed authority'})`;
}

/** Whether a certificate is outside its dates, in words; null when it is inside them */
export function outsideItsDates(certificate: TlsCertificate): { kind: 'expired' | 'not-yet-valid'; message: string } | null {
  const { checkedAt, validFrom, validTo } = certificate;
  const name = certificateName(certificate);
  if (validTo <= checkedAt) {
    return { kind: 'expired', message: `${name} expired on ${dateOf(validTo)}, ${daysOrHours(checkedAt - validTo)} ago` };
  }
  return checkedAt < validFrom ? { kind: 'not-yet-valid', message: `${name} is not valid until ${dateOf(validFrom)}` } : null;
}

const FAILURES: Record<string, TlsUnreadable['failure']> = { ENOTFOUND: 'dns', EAI_AGAIN: 'dns', ECONNREFUSED: 'refused' };

/** A certificate name field: a string, or a list when the field repeats */
const first = (value: string | string[] | undefined): string | undefined => [value].flat()[0] || undefined;

/**
 * Close a connection the way a browser does, so a server's log does not show a
 * broken handshake. Nothing waits for it, and it never keeps the process up.
 */
function hangUp(socket: tls.TLSSocket): void {
  socket.end();
  socket.resume();
  socket.unref();
  setTimeout(() => socket.destroy(), 1000).unref();
}

/**
 * Connect to the host of an `https:` URL and read its certificate. Resolves
 * with the reason when it cannot, and also when `signal` fires: the caller
 * tells a cancelled run apart by the signal itself.
 */
export function readCertificate(url: string, options: { timeoutMs: number; signal?: AbortSignal }): Promise<TlsReading> {
  const host = tlsHostOf(url);
  const { hostname, port } = new URL(url);
  const bare = hostname.replace(/^\[|\]$/g, '');
  const { signal, timeoutMs } = options;

  return new Promise((resolve) => {
    let socket: tls.TLSSocket | undefined;
    let settled = false;
    // Ends a proxy's CONNECT still waiting when the reading is over
    const tunnel = new AbortController();
    const settle = (reading: TlsReading) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      if ('failure' in reading) {
        socket?.destroy();
        tunnel.abort();
      } else if (socket) hangUp(socket);
      resolve(reading);
    };
    const unreadable = (failure: TlsUnreadable['failure'], message: string) =>
      settle({ host, checkedAt: Date.now(), failure, message });
    const onError = (error: Error) =>
      isPrivateAddressError(error)
        ? unreadable('private-address', error.message)
        : unreadable(FAILURES[(error as NodeJS.ErrnoException).code ?? ''] ?? 'network', error.message);
    const onAbort = () => unreadable('network', 'The run was cancelled');
    const timer = setTimeout(() => unreadable('timeout', `No TLS handshake within ${timeoutMs} ms`), timeoutMs);
    if (signal?.aborted) return onAbort();
    signal?.addEventListener('abort', onAbort, { once: true });

    const handshake = {
      // An IP address is not a name to ask for (RFC 6066)
      servername: isIP(bare) ? '' : bare,
      ALPNProtocols: ['http/1.1'],
      // The certificate is what is being read, so a bad one must not end the
      // handshake. Nothing is sent over the connection, and the outcome of
      // the verification is reported in `untrusted`.
      rejectUnauthorized: false,
    };
    try {
      const policy = currentNetPolicy();
      const target = new URL(url);
      const proxy = proxyFor(target, proxySettings(), policy);
      if (proxy) {
        refusePrivateLiteral(policy, target);
        openTunnel(proxy, `${hostname}:${port || 443}`, tunnel.signal).then((through) => {
          if (settled) return through.destroy();
          // Node checks the names against `host`, which a socket does not have
          read(tls.connect({ ...handshake, socket: through, host: bare }));
        }, onError);
        return;
      }
      read(
        tls.connect({
          ...handshake,
          host: bare,
          port: Number(port || 443),
          lookup: lookupUnder(policy, hostname, port || '443') as never,
        })
      );
    } catch (error) {
      return onError(error as Error);
    }

    function read(opened: tls.TLSSocket): void {
      socket = opened;
      // Stays on after settling: a socket being closed can still report an error
      opened.on('error', onError);
      opened.once('close', () => unreadable('network', 'The connection closed before the handshake ended'));
      opened.once('secureConnect', () => {
        const certificate = opened.getPeerCertificate();
        const validFrom = Date.parse(certificate?.valid_from);
        const validTo = Date.parse(certificate?.valid_to);
        if (Number.isNaN(validFrom) || Number.isNaN(validTo)) {
          return unreadable('network', 'The server presented no certificate with readable dates');
        }
        const organization = first(certificate.issuer?.O);
        const name = first(certificate.issuer?.CN);
        // The types call it an Error; it is the code of one
        const problem = opened.authorizationError as unknown as string | Error | null;
        settle({
          host,
          checkedAt: Date.now(),
          validFrom,
          validTo,
          issuer: { ...(organization && { organization }), ...(name && { name }) },
          subject: first(certificate.subject?.CN) ?? null,
          altNames: (certificate.subjectaltname ?? '')
            .split(', ')
            .map((entry) => entry.replace(/^(DNS|IP Address):/, ''))
            .filter(Boolean),
          protocol: opened.getProtocol(),
          untrusted: opened.authorized ? null : String((problem as { code?: string } | null)?.code ?? problem ?? 'unknown'),
        });
      });
    }
  });
}
