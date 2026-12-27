import type { AuditContext, RuleResult } from '../types.js';
import { finalUrlOf } from '../crawler/url-filter.js';
import { notMeasured } from './define-rule.js';

/**
 * Whether a host names this machine: `localhost` and its subdomains (RFC 6761
 * reserves `.localhost` for loopback), the 127.0.0.0/8 loopback block, the
 * unspecified address 0.0.0.0 and the IPv6 loopback ::1. A private-network
 * address (192.168.x) and a staging name are other machines, and are not.
 *
 * `net/address.ts` classifies the same addresses with every private range as
 * one; `loopback.test.ts` holds the two together.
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

type Page = Pick<AuditContext, 'url' | 'finalUrl'>;

/** The address the page was served from, when that is this machine: a development server */
function loopbackPage(page: Page): URL | null {
  try {
    const url = new URL(finalUrlOf(page as AuditContext));
    return isLoopbackHost(url.hostname) ? url : null;
  } catch {
    return null;
  }
}

const portOf = (url: URL): string => url.port || (url.protocol === 'https:' || url.protocol === 'wss:' ? '443' : '80');

/**
 * Whether a URL is the audited development server itself. The names of this
 * machine are one host, so a page read at `127.0.0.1:3000` that writes
 * `localhost:3000` links to itself; another port is another server.
 */
export function isAuditedLocalServer(url: URL, page: Page): boolean {
  const own = loopbackPage(page);
  return own !== null && isLoopbackHost(url.hostname) && portOf(url) === portOf(own);
}

/**
 * The answer of a rule that a development server says nothing about: the
 * live site has another address, and its own certificate and redirects.
 *
 * @param unknown - What cannot be told, after "so": "it cannot show whether the live site uses HTTPS"
 * @returns The not-measured result, or null when the page is not on this machine
 */
export function notToldFromLoopback(ruleId: string, page: Page, unknown: string): RuleResult | null {
  const url = loopbackPage(page);
  if (!url) return null;
  return notMeasured(
    ruleId,
    `The audited address, ${url.host}, is on this computer, so ${unknown}`,
    { auditedHost: url.host },
    'not-applicable'
  );
}
