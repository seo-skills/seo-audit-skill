/** Apart from what reads it, and with no import: the form of the app asks it too, in a browser */

/**
 * Whether a host names this machine: `localhost` and its subdomains (RFC 6761
 * reserves `.localhost` for loopback), the 127.0.0.0/8 loopback block, the
 * unspecified address 0.0.0.0 and the IPv6 loopback ::1. A private-network
 * address (192.168.x) and a staging name are other machines, and are not.
 *
 * `address.ts` classifies the same addresses with every private range as
 * one; `rules/loopback.test.ts` holds the two together.
 *
 * @param hostname - As `URL.hostname` gives it, an IPv6 address in brackets
 */
export function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  return (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    /^127(?:\.\d{1,3}){3}$/.test(host) ||
    host === '0.0.0.0' ||
    host === '[::1]' ||
    /^\[::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}\]$/.test(host)
  );
}
