import type { AuditsDatabase } from './audits-db/index.js';

/**
 * Which site an audit belongs to.
 *
 * A site is a host with its port, as a browser's origin has it, and without
 * the scheme: `example.com` for both http and https on their own ports,
 * `localhost:3000` and `localhost:4000` for two sites on one machine. Every
 * comparison, history and trend groups stored audits by this name.
 */
export function domainOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

const hostnameIn = (domain: string): string => domain.replace(/:\d+$/, '');

export interface FoundSite {
  domain: string;
  /** Sites on other ports of the same host, when what was asked for has no audits of its own */
  ports: string[];
}

/**
 * The stored site somebody means by a URL or a name typed on the command
 * line. A host without a port also finds the one site stored on another port
 * of it, as it always did; with several, none is picked.
 */
export function findSite(db: AuditsDatabase, target: string): FoundSite {
  // Typed without a scheme, `example.com:80` and `:443` both name a default port
  const domain = target.includes('://') ? domainOf(target) : domainOf(`https://${target}`).replace(/:80$/, '');
  const stored = db.getAuditedDomains();
  if (stored.includes(domain) || hostnameIn(domain) !== domain) return { domain, ports: portsOf(stored, domain) };
  const ports = portsOf(stored, domain);
  return ports.length === 1 ? { domain: ports[0]!, ports: [] } : { domain, ports };
}

/** Addresses of one machine or network, which seldom serve https */
const LOCAL_HOST = /^(?:localhost|[^:]+\.localhost|\[.*\]|\d+(?:\.\d+){3})(?::\d+)?$/;

/** The start page of a site known by its name alone: a guess, for a command to copy */
export const likelyUrl = (domain: string): string => `${LOCAL_HOST.test(domain) ? 'http' : 'https'}://${domain}`;

const portsOf = (stored: string[], domain: string): string[] =>
  stored.filter((other) => other !== domain && hostnameIn(other) === hostnameIn(domain));

/** The hint that names the sites stored on other ports; undefined without any */
export function otherPorts({ ports }: FoundSite): string | undefined {
  if (ports.length === 0) return undefined;
  return `Stored on this host: ${ports.join(', ')}. Name one with its port.`;
}
