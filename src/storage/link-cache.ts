import type Database from 'better-sqlite3';
import { openDatabase } from './open-database.js';
import * as fs from 'fs';
import * as path from 'path';
import { getLinkCachePath } from './paths.js';

/**
 * Cached link check result
 */
export interface CachedLinkResult {
  /** URL that was checked */
  url: string;
  /** HTTP status code (0 if error) */
  statusCode: number;
  /** Error message if check failed */
  error?: string;
  /**
   * Where the check ended after its redirects; the URL itself when there were
   * none. Absent on a row written before 9.0.0, which kept only the status:
   * whether that link redirects is not known.
   */
  finalUrl?: string;
  /** What the URL itself answered when it redirected; absent when it did not, or on a row that does not say */
  redirectStatus?: number;
  /** When the check was performed (ISO string) */
  checkedAt: string;
  /** Whether the result is still valid based on TTL */
  isValid: boolean;
}

interface LinkCacheRow {
  url: string;
  status_code: number;
  error: string | null;
  checked_at: string;
  final_url: string | null;
  redirect_status: number | null;
}

const SELECT_ROW = 'SELECT url, status_code, error, checked_at, final_url, redirect_status FROM link_cache';
const INSERT_ROW = `
  INSERT OR REPLACE INTO link_cache (url, status_code, error, checked_at, final_url, redirect_status)
  VALUES (?, ?, ?, ?, ?, ?)
`;

/**
 * Options for the LinkCache
 */
export interface LinkCacheOptions {
  /** Cache time-to-live in days (default: 7) */
  ttlDays: number;
  /** Custom database path (for testing) */
  dbPath?: string;
}

/**
 * SQLite-based cache for external link check results
 */
export class LinkCache {
  private db: Database.Database;
  private ttlMs: number;

  constructor(options: Partial<LinkCacheOptions> = {}) {
    const ttlDays = options.ttlDays ?? 7;
    this.ttlMs = ttlDays * 24 * 60 * 60 * 1000;

    // Ensure global directory exists
    const dbPath = options.dbPath ?? getLinkCachePath();
    const dir = path.dirname(dbPath);

    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    // Open database
    this.db = openDatabase(dbPath);

    // Enable WAL mode for better concurrent performance
    this.db.pragma('journal_mode = WAL');

    // Create table if not exists
    this.db.prepare(`
      CREATE TABLE IF NOT EXISTS link_cache (
        url TEXT PRIMARY KEY,
        status_code INTEGER NOT NULL,
        error TEXT,
        checked_at TEXT NOT NULL,
        final_url TEXT,
        redirect_status INTEGER
      )
    `).run();
    this.addColumn('final_url', 'TEXT');
    this.addColumn('redirect_status', 'INTEGER');

    // Create index on checked_at for cleanup
    this.db.prepare(`
      CREATE INDEX IF NOT EXISTS idx_checked_at ON link_cache(checked_at)
    `).run();
  }

  /**
   * Bring a file written before 9.0.0 up to date. Its rows stay as they are,
   * and an earlier version can go on using the file.
   */
  private addColumn(column: string, type: string): void {
    const missing = () => !(this.db.pragma('table_info(link_cache)') as Array<{ name: string }>).some(({ name }) => name === column);
    if (!missing()) return;
    // Read again under the write lock: another run may be opening the same file
    this.db
      .transaction(() => {
        if (missing()) this.db.exec(`ALTER TABLE link_cache ADD COLUMN ${column} ${type}`);
      })
      .immediate();
  }

  private toResult(row: LinkCacheRow): CachedLinkResult {
    return {
      url: row.url,
      statusCode: row.status_code,
      error: row.error ?? undefined,
      ...(row.final_url !== null && { finalUrl: row.final_url }),
      ...(row.redirect_status !== null && { redirectStatus: row.redirect_status }),
      checkedAt: row.checked_at,
      isValid: Date.now() - new Date(row.checked_at).getTime() < this.ttlMs,
    };
  }

  /**
   * Get cached result for a URL
   * @param url - URL to look up
   * @returns Cached result or null if not found or expired
   */
  get(url: string): CachedLinkResult | null {
    const row = this.db.prepare(`${SELECT_ROW} WHERE url = ?`).get(url) as LinkCacheRow | undefined;
    return row ? this.toResult(row) : null;
  }

  /**
   * Get cached results for multiple URLs
   * @param urls - URLs to look up
   * @returns Map of URL to cached result (only includes found results)
   */
  getMany(urls: string[]): Map<string, CachedLinkResult> {
    if (urls.length === 0) {
      return new Map();
    }

    // Use a single query with IN clause for efficiency
    const placeholders = urls.map(() => '?').join(',');
    const rows = this.db.prepare(`${SELECT_ROW} WHERE url IN (${placeholders})`).all(...urls) as LinkCacheRow[];
    return new Map(rows.map((row) => [row.url, this.toResult(row)]));
  }

  /**
   * Store a link check result
   * @param url - URL that was checked
   * @param statusCode - HTTP status code (0 for errors)
   * @param error - Error message if check failed
   * @param finalUrl - Where the check ended; a row stored without it does not
   *                   say whether the link redirects
   * @param redirectStatus - What the URL itself answered, when it redirected
   */
  set(url: string, statusCode: number, error?: string, finalUrl?: string, redirectStatus?: number): void {
    this.setMany([
      { url, statusCode, ...(error !== undefined && { error }), ...(finalUrl !== undefined && { finalUrl }), ...(redirectStatus !== undefined && { redirectStatus }) },
    ]);
  }

  /**
   * Store multiple link check results
   * @param results - Array of results to store
   */
  setMany(results: Array<{ url: string; statusCode: number; error?: string; finalUrl?: string; redirectStatus?: number }>): void {
    const stmt = this.db.prepare(INSERT_ROW);
    const now = new Date().toISOString();
    const insertMany = this.db.transaction((items: typeof results) => {
      for (const item of items) {
        stmt.run(item.url, item.statusCode, item.error ?? null, now, item.finalUrl ?? null, item.redirectStatus ?? null);
      }
    });

    insertMany(results);
  }

  /**
   * Remove expired entries from the cache
   * @returns Number of entries removed
   */
  cleanup(): number {
    const cutoffDate = new Date(Date.now() - this.ttlMs).toISOString();

    const stmt = this.db.prepare(`
      DELETE FROM link_cache
      WHERE checked_at < ?
    `);

    const result = stmt.run(cutoffDate);
    return result.changes;
  }

  /**
   * Get cache statistics
   */
  getStats(): { totalEntries: number; validEntries: number; expiredEntries: number } {
    const cutoffDate = new Date(Date.now() - this.ttlMs).toISOString();

    const totalStmt = this.db.prepare('SELECT COUNT(*) as count FROM link_cache');
    const validStmt = this.db.prepare('SELECT COUNT(*) as count FROM link_cache WHERE checked_at >= ?');

    const total = (totalStmt.get() as { count: number }).count;
    const valid = (validStmt.get(cutoffDate) as { count: number }).count;

    return {
      totalEntries: total,
      validEntries: valid,
      expiredEntries: total - valid,
    };
  }

  /**
   * Clear all cache entries
   */
  clear(): void {
    this.db.prepare('DELETE FROM link_cache').run();
  }

  /**
   * Close the database connection
   */
  close(): void {
    this.db.close();
  }
}

/**
 * Create a link cache instance
 * @param options - Cache options
 * @returns LinkCache instance
 */
export function createLinkCache(options?: Partial<LinkCacheOptions>): LinkCache {
  return new LinkCache(options);
}
