/**
 * What a run read about the site as a whole: its robots.txt and the URLs its
 * sitemaps list, one row per audit in `audit_site`.
 *
 * Kept whole, not as counts, so two audits can be compared: the lines of
 * robots.txt that changed, the URLs added to the sitemap or dropped from it,
 * crawled or not. No row means not stored (an audit from before schema 10, an
 * interrupted one, or `analyze`), which is not the same as a site with
 * neither file.
 */
import { createHash } from 'node:crypto';
import * as zlib from 'node:zlib';
import type Database from 'better-sqlite3';
import type { SitemapFetchResult, SitemapGap } from '../../types.js';
import type { RobotsSnapshot, RobotsTxtOutcome } from '../../crawler/robots.js';
import { redactUserinfo, redactUserinfoDeep, stripUserinfo } from '../../crawler/url-filter.js';

/** What `Auditor.getSiteFiles()` hands over */
export interface SiteFiles {
  robots: RobotsSnapshot;
  sitemap: SitemapFetchResult;
}

/** Most of a robots.txt kept, in characters; Google reads the first 500 KiB */
export const MAX_ROBOTS_STORED = 512 * 1024;
/** Most sitemap URLs kept: as many as a run reads (`crawler/sitemap.ts`) */
export const MAX_SITEMAP_URLS_STORED = 50_000;

export interface StoredSiteFiles {
  robots: {
    url: string;
    /** `ok`: read. `absent`: a 4xx, there is none. `error`: could not be read */
    outcome: RobotsTxtOutcome;
    /** HTTP status; null when nothing answered */
    status: number | null;
    /** Why it could not be read, on `error` */
    problem: string | null;
    /** The file; null unless `outcome` is `ok` */
    content: string | null;
    /** SHA-256 of the whole file, also when `content` was cut */
    hash: string | null;
    truncated: boolean;
  };
  sitemap: {
    /** Every page URL listed, in the order read; empty when the site has no sitemap */
    urls: string[];
    /** How many were listed; more than `urls` holds when `truncated` */
    total: number;
    /** The list was cut, by the run or here */
    truncated: boolean;
    /** Every sitemap the site declares was read in full: only then does a missing URL mean it is not listed */
    complete: boolean;
    gaps: SitemapGap[];
    /** The sitemap documents read */
    sources: string[];
  };
}

/** Store an audit's site files, replacing what it had */
export function writeSiteFiles(db: Database.Database, auditId: number, { robots, sitemap }: SiteFiles): void {
  const content = robots.outcome === 'ok' ? redactUserinfo(robots.content ?? '') : null;
  const kept = content?.slice(0, MAX_ROBOTS_STORED) ?? null;
  const urls = sitemap.urls.slice(0, MAX_SITEMAP_URLS_STORED).map(stripUserinfo);
  const cut = urls.length < sitemap.urls.length || sitemap.gaps.some((gap) => gap.kind === 'truncated');
  db.prepare(`
    INSERT OR REPLACE INTO audit_site (
      audit_id, robots_url, robots_outcome, robots_status, robots_problem, robots_gzip, robots_hash, robots_truncated,
      sitemap_urls_gzip, sitemap_total, sitemap_truncated, sitemap_complete, sitemap_gaps_json, sitemap_sources_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    auditId,
    stripUserinfo(robots.url),
    robots.outcome,
    robots.status,
    robots.problem ?? null,
    kept === null ? null : zlib.gzipSync(kept),
    content === null ? null : createHash('sha256').update(content).digest('hex'),
    content !== null && kept!.length < content.length ? 1 : 0,
    zlib.gzipSync(JSON.stringify(urls)),
    sitemap.urls.length,
    cut ? 1 : 0,
    sitemap.complete ? 1 : 0,
    JSON.stringify(redactUserinfoDeep(sitemap.gaps)),
    JSON.stringify(sitemap.sources.map(stripUserinfo))
  );
}

/** An audit's robots.txt and sitemap URLs; null when they were not stored */
export function getSiteFiles(db: Database.Database, auditId: number): StoredSiteFiles | null {
  const row = db.prepare('SELECT * FROM audit_site WHERE audit_id = ?').get(auditId) as
    | {
        robots_url: string;
        robots_outcome: RobotsTxtOutcome;
        robots_status: number | null;
        robots_problem: string | null;
        robots_gzip: Buffer | null;
        robots_hash: string | null;
        robots_truncated: number;
        sitemap_urls_gzip: Buffer;
        sitemap_total: number;
        sitemap_truncated: number;
        sitemap_complete: number;
        sitemap_gaps_json: string;
        sitemap_sources_json: string;
      }
    | undefined;
  if (!row) return null;
  return {
    robots: {
      url: row.robots_url,
      outcome: row.robots_outcome,
      status: row.robots_status,
      problem: row.robots_problem,
      content: row.robots_gzip ? zlib.gunzipSync(row.robots_gzip).toString('utf8') : null,
      hash: row.robots_hash,
      truncated: row.robots_truncated === 1,
    },
    sitemap: {
      urls: JSON.parse(zlib.gunzipSync(row.sitemap_urls_gzip).toString('utf8')) as string[],
      total: row.sitemap_total,
      truncated: row.sitemap_truncated === 1,
      complete: row.sitemap_complete === 1,
      gaps: JSON.parse(row.sitemap_gaps_json) as SitemapGap[],
      sources: JSON.parse(row.sitemap_sources_json) as string[],
    },
  };
}
