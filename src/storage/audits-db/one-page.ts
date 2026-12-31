/**
 * Which page an audit of one page is about, however its address was written.
 * `http://www.shop.test/a/#top` and `https://shop.test/a` are one page to who
 * asks for them, so two such audits are held against each other.
 *
 * Never for a crawl: there the two forms can be two pages, one of them only a
 * redirect to the other, and each is matched by its own address.
 */
import type Database from 'better-sqlite3';
import { isCrawl } from './audit-kinds.js';

/** An address without what does not make it another page: the scheme, `www.`, a last slash and the fragment */
export function looseKey(url: string, withHost = true): string {
  try {
    const { host, pathname, search } = new URL(url);
    return `${withHost ? host.replace(/^www\./, '') : ''}${pathname.replace(/\/+$/, '')}${search}`;
  } catch {
    return url;
  }
}

/** One address by the URL standard: `https://shop.test` and `https://shop.test/` are written alike */
export function sameHref(a: string, b: string): boolean {
  try {
    return new URL(a).href === new URL(b).href;
  } catch {
    return a === b;
  }
}

/** What is read of a stored audit here */
export interface AuditedOnce {
  /** `audits.id` */
  id: number;
  domain: string;
  startUrl: string;
  pagesAudited: number;
  run: { crawl?: boolean } | null;
}

/** Every address of the page an audit of one page is about: the one asked for and where it led */
function keysOf(db: Database.Database, audit: AuditedOnce, withHost: boolean): Set<string> {
  const stored = db.prepare('SELECT url, final_url FROM audit_pages WHERE audit_id = ?').all(audit.id) as Array<{ url: string; final_url: string | null }>;
  return new Set([audit.startUrl, ...stored.flatMap(({ url, final_url }) => (final_url === null ? [url] : [url, final_url]))].map((url) => looseKey(url, withHost)));
}

const oneEach = (a: AuditedOnce, b: AuditedOnce): boolean => a.id !== b.id && !isCrawl(a) && !isCrawl(b);

/** Audits of one page each, and not of the same one. On two sites only the path counts: a page there and its copy here are one page */
export function ofDifferentPages(db: Database.Database, a: AuditedOnce, b: AuditedOnce): boolean {
  if (!oneEach(a, b)) return false;
  const withHost = a.domain === b.domain;
  const known = keysOf(db, a, withHost);
  return ![...keysOf(db, b, withHost)].some((key) => known.has(key));
}

/**
 * Audits of one page each that asked for the same one on the same site. One of
 * them may have been redirected to the address the other asked for; two
 * addresses that only lead to the same login page are two pages.
 */
export function ofOnePage(db: Database.Database, a: AuditedOnce, b: AuditedOnce): boolean {
  if (!oneEach(a, b)) return false;
  return keysOf(db, a, true).has(looseKey(b.startUrl)) || keysOf(db, b, true).has(looseKey(a.startUrl));
}

/** An address on the page's own site without the scheme and `www.`, which follow the address the page was asked for by; any other as it is */
export function onSite(site: string): (url: string) => string {
  const hostOf = (url: string) => new URL(url).host.replace(/^www\./, '');
  const own = hostOf(site);
  return (url) => {
    try {
      return hostOf(url) === own ? url.replace(/^https?:\/\/(?:www\.)?/i, '') : url;
    } catch {
      return url;
    }
  };
}
