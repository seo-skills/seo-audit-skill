/** The address of a site as a person types it into the form */

import { isLoopbackHost } from '../../src/net/loopback-host.js';

/** The addresses routers and offices give out; a server there seldom has a certificate */
const PRIVATE_IPV4 = /^(?:10|192\.168|172\.(?:1[6-9]|2\d|3[01]))\./;

/**
 * With the scheme it leaves out, as browsers choose it: https, and http for
 * this machine and a private address, where a development server speaks
 * nothing else. An address with a scheme is sent as typed, so a refusal names
 * "ftp://example.com" and not a host called "ftp".
 */
export function withScheme(typed: string): string {
  const address = typed.trim();
  if (!address || /^[a-z][a-z0-9+.-]*:\/\//i.test(address)) return address;
  let host = '';
  try {
    host = new URL(`http://${address}`).hostname;
  } catch {
    // Not an address either way: the run says so
  }
  const local = isLoopbackHost(host) || (/^[\d.]+$/.test(host) && PRIVATE_IPV4.test(host));
  return `${local ? 'http' : 'https'}://${address}`;
}
