/**
 * Which of an audit's pages only redirect to another of them.
 *
 * A fetch follows redirects, so the row of a URL that redirects repeats the
 * links of the page it leads to. Whoever counts links meets each page once:
 * here, by the same reading as the checks (`site/redirect-aliases.ts`).
 */
import type Database from 'better-sqlite3';
import { UrlFilter } from '../../crawler/url-filter.js';
import { landingKey, redirectsTo } from '../../site/redirect-aliases.js';
import type { SiteContext } from '../../types.js';

/** How a crawl keys its URLs: no fragment, no slash at the end, no campaign parameters, the rest in order */
const urls = new UrlFilter();
export const pageKey = (url: string): string => urls.normalizeUrl(url);

export interface PageAliases {
  /** `audit_pages.id` of the rows that repeat another row's page */
  repeated: ReadonlySet<number>;
  /** By a page's key: the rows of the URLs that redirect to it */
  leading: ReadonlyMap<string, readonly number[]>;
}

const NONE: PageAliases = { repeated: new Set(), leading: new Map() };

/** Of finished audits, by their public id: a row id can be given again once its audit is deleted */
const known = new WeakMap<Database.Database, Map<string, PageAliases>>();
const REMEMBERED = 20;

export function pageAliases(db: Database.Database, auditId: number): PageAliases {
  const audit = db.prepare("SELECT audit_id AS name, links_state = 'complete' AS settled FROM audits WHERE id = ?").get(auditId) as { name: string; settled: number | null } | undefined;
  if (!audit) return NONE;
  let cache = known.get(db);
  if (!cache) known.set(db, (cache = new Map()));
  const cached = cache.get(audit.name);
  if (cached) return cached;
  const aliases = readAliases(db, auditId);
  if (audit.settled) {
    if (cache.size >= REMEMBERED) cache.clear();
    cache.set(audit.name, aliases);
  }
  return aliases;
}

function readAliases(db: Database.Database, auditId: number): PageAliases {
  type Row = { id: number; url: string; finalUrl: string | null; redirects: number; status: number | null; state: string };
  const rows = db
    .prepare('SELECT id, url, final_url AS finalUrl, redirects, status_code AS status, state FROM audit_pages WHERE audit_id = ? ORDER BY position')
    .all(auditId) as Row[];
  const redirects = new Map<string, string>();
  for (const { url, finalUrl, redirects: hops } of rows) {
    if (hops === 0 || !finalUrl) continue;
    const [from, to] = [pageKey(url), pageKey(finalUrl)];
    if (from !== to) redirects.set(from, to);
  }
  if (redirects.size === 0) return NONE;

  const ids = new Map(rows.map(({ id, url }) => [pageKey(url), id]));
  const site = {
    normalize: (url: string) => url,
    redirectTargetByUrl: redirects,
    pages: new Map(rows.map(({ url, status, state }) => [pageKey(url), { statusCode: status ?? 0, rateLimited: state === 'rate-limited' }])),
  } as unknown as SiteContext;
  const repeated = new Set<number>();
  const leading = new Map<string, number[]>();
  for (const [key, id] of ids) {
    if (redirectsTo(site, key) !== undefined) repeated.add(id);
    const page = landingKey(site, key);
    if (page === key) continue;
    const rowsHere = leading.get(page);
    if (rowsHere) rowsHere.push(id);
    else leading.set(page, [id]);
  }
  return { repeated, leading };
}

/** The audit's `inlinks` were stored by a version that counted a page again for each URL redirecting to it, and some do */
export function hasOlderInlinks(db: Database.Database, auditId: number): boolean {
  if (db.prepare('SELECT link_counts FROM audits WHERE id = ?').pluck().get(auditId) !== null) return false;
  if (pageAliases(db, auditId).repeated.size === 0) return false;
  return db.prepare('SELECT 1 FROM audit_pages WHERE audit_id = ? AND inlinks > 0 LIMIT 1').get(auditId) !== undefined;
}
