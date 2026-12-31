import type { AuditsDatabase } from './audits-db/index.js';
import { domainOf } from './domain.js';

const hostnameIn = (domain: string): string => domain.replace(/:\d+$/, '');

export interface FoundSite {
  domain: string;
  /** Sites on other ports of the same host, when what was asked for has no audits of its own */
  ports: string[];
  /** The site as it was asked for, when only the one with or without `www.` is stored */
  asked?: string;
}

/** The same site with `www.`, or without it */
export const wwwSister = (domain: string): string => (domain.startsWith('www.') ? domain.slice(4) : `www.${domain}`);

/**
 * The stored site somebody means by a URL or a name typed on the command
 * line. A host without a port also finds the one site stored on another port
 * of it, as it always did; with several, none is picked. A site filed under
 * its other name, with or without `www.`, is found when the one asked for is
 * not stored: most sites answer on both and are audited on one.
 */
export function findSite(db: AuditsDatabase, target: string): FoundSite {
  // Typed without a scheme, `example.com:80` and `:443` both name a default port
  const domain = target.includes('://') ? domainOf(target) : domainOf(`https://${target}`).replace(/:80$/, '');
  const stored = db.getAuditedDomains();
  const found = storedAs(stored, domain);
  if (stored.includes(found.domain) || found.ports.length > 0) return found;
  const sister = storedAs(stored, wwwSister(domain));
  return stored.includes(sister.domain) ? { ...sister, asked: domain } : found;
}

function storedAs(stored: string[], domain: string): FoundSite {
  const ports = portsOf(stored, domain);
  if (stored.includes(domain) || hostnameIn(domain) !== domain) return { domain, ports };
  return ports.length === 1 ? { domain: ports[0]!, ports: [] } : { domain, ports };
}

/** Says that a command reads the site under its other name; undefined when it is the one asked for */
export function openedInstead({ domain, asked }: FoundSite): string | undefined {
  return asked && `No audit of ${asked} is stored. This is ${domain}.`;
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
