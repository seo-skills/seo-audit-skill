import type Database from 'better-sqlite3';
import { domainOf } from '../domain.js';

/**
 * Initialize the audits database schema
 *
 * @param db - better-sqlite3 database instance
 */
export function initializeAuditsSchema(db: Database.Database): void {
  // Set pragmas. busy_timeout is short on purpose: better-sqlite3's busy wait
  // blocks the whole event loop, so callers that can afford to wait retry
  // asynchronously instead (see save-audit.ts).
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 500');
  // A crawl commits a small transaction every second or so. Under WAL, NORMAL
  // skips the disk flush on each one: a killed process loses nothing, a power
  // cut may lose the last commits, and neither can damage the file.
  db.pragma('synchronous = NORMAL');

  // Audits table - main audit records
  db.prepare(`
    CREATE TABLE IF NOT EXISTS audits (
      id INTEGER PRIMARY KEY,
      audit_id TEXT NOT NULL UNIQUE,
      domain TEXT NOT NULL,
      project_name TEXT,
      crawl_id TEXT,
      start_url TEXT NOT NULL,
      overall_score INTEGER NOT NULL,
      total_rules INTEGER DEFAULT 0,
      passed_count INTEGER DEFAULT 0,
      warning_count INTEGER DEFAULT 0,
      failed_count INTEGER DEFAULT 0,
      pages_audited INTEGER DEFAULT 1,
      config_json TEXT,
      started_at TEXT DEFAULT (datetime('now')),
      completed_at TEXT,
      status TEXT DEFAULT 'running'
    )
  `).run();

  // Category results table
  db.prepare(`
    CREATE TABLE IF NOT EXISTS audit_categories (
      id INTEGER PRIMARY KEY,
      audit_id INTEGER NOT NULL REFERENCES audits(id) ON DELETE CASCADE,
      category_id TEXT NOT NULL,
      category_name TEXT NOT NULL,
      score INTEGER NOT NULL,
      weight INTEGER NOT NULL,
      pass_count INTEGER DEFAULT 0,
      warn_count INTEGER DEFAULT 0,
      fail_count INTEGER DEFAULT 0,
      UNIQUE(audit_id, category_id)
    )
  `).run();

  // One row per rule per page, passes included: how audits were stored through
  // schema 9. Old audits are read from here; new ones use the three tables
  // below and never write to it (`db migrate` of an old JSON report does).
  db.prepare(`
    CREATE TABLE IF NOT EXISTS audit_results (
      id INTEGER PRIMARY KEY,
      audit_id INTEGER NOT NULL REFERENCES audits(id) ON DELETE CASCADE,
      category_id TEXT NOT NULL,
      rule_id TEXT NOT NULL,
      rule_name TEXT NOT NULL,
      page_url TEXT NOT NULL,
      page_url_hash TEXT NOT NULL,
      status TEXT NOT NULL,
      score INTEGER NOT NULL,
      message TEXT NOT NULL,
      details_json TEXT,
      executed_at TEXT DEFAULT (datetime('now'))
    )
  `).run();

  // One row per rule of an audit: on how many pages it passed, warned, failed
  // and took no reading. Every score, total and summary is made of these, so
  // a pass needs no row of its own.
  db.prepare(`
    CREATE TABLE IF NOT EXISTS audit_rules (
      id INTEGER PRIMARY KEY,
      audit_id INTEGER NOT NULL REFERENCES audits(id) ON DELETE CASCADE,
      category_id TEXT NOT NULL,
      rule_id TEXT NOT NULL,
      rule_name TEXT NOT NULL,
      position INTEGER NOT NULL,
      weight REAL NOT NULL DEFAULT 0,
      advisory INTEGER NOT NULL DEFAULT 0,
      pass_pages INTEGER NOT NULL DEFAULT 0,
      warn_pages INTEGER NOT NULL DEFAULT 0,
      fail_pages INTEGER NOT NULL DEFAULT 0,
      not_measured_pages INTEGER NOT NULL DEFAULT 0,
      pass_page_url TEXT,
      pass_message TEXT,
      pass_details_json TEXT,
      pass_more_json TEXT,
      UNIQUE(audit_id, rule_id)
    )
  `).run();

  // One row per URL a run requested, in crawl order. `id` is what anything
  // stored per page refers to: findings do, and stored HTML can.
  //
  // A URL without a row was not requested, which says nothing about it: not
  // that it is clean, nor that it is gone. `state` says how a request ended:
  //   audited        an answer, any status, checked by the rules
  //   error          no answer (network, timeout, too many redirects)
  //   rate-limited   still refused after the retries
  //   redirect-loop  redirects that lead back to themselves
  //   off-host       redirected to another site; not checked
  //   not-html       answered with a file, not an HTML page; not checked
  //
  // `final_url` is where the redirects ended (the URL itself when there were
  // none, NULL when there was no answer); `redirect_target` is where the first
  // one pointed. `in_sitemap` is 1 or 0 for the sitemaps the run read
  // (`audit_site` says whether that was all of them), NULL when it read none
  // or was interrupted before it did.
  //
  // The vitals are what the browser measured on this page, pass or not, and
  // NULL where it measured nothing. `render_state` says why: `off` (the run
  // did not render), `done` (rendered; the browser gave no reading),
  // `time-limit`, `load-timeout`, `failed`, or `skipped` (no page to visit).
  // NULL: stored without it.
  db.prepare(`
    CREATE TABLE IF NOT EXISTS audit_pages (
      id INTEGER PRIMARY KEY,
      audit_id INTEGER NOT NULL REFERENCES audits(id) ON DELETE CASCADE,
      position INTEGER NOT NULL,
      url TEXT NOT NULL,
      final_url TEXT,
      state TEXT NOT NULL,
      status_code INTEGER,
      first_status INTEGER,
      redirects INTEGER NOT NULL DEFAULT 0,
      redirect_target TEXT,
      error TEXT,
      content_type TEXT,
      depth INTEGER,
      indexability TEXT,
      indexability_reason TEXT,
      nofollow INTEGER NOT NULL DEFAULT 0,
      title TEXT,
      description TEXT,
      h1 TEXT,
      canonical TEXT,
      lang TEXT,
      page_kind TEXT,
      word_count INTEGER,
      response_ms INTEGER,
      size_bytes INTEGER,
      images INTEGER,
      inlinks INTEGER,
      outlinks INTEGER,
      external_links INTEGER,
      in_sitemap INTEGER,
      content_hash TEXT,
      main_hash TEXT,
      render_state TEXT,
      lcp_ms REAL,
      cls REAL,
      inp_ms REAL,
      fcp_ms REAL,
      ttfb_ms REAL,
      tbt_ms REAL,
      dom_nodes INTEGER,
      fail_count INTEGER NOT NULL DEFAULT 0,
      warn_count INTEGER NOT NULL DEFAULT 0,
      not_measured_count INTEGER NOT NULL DEFAULT 0,
      UNIQUE(audit_id, position)
    )
  `).run();

  // The numbers rules read on a page, whether the check passed or not (see
  // `page-metrics.ts` for the names). A number no rule read has no row. The
  // names are kept once, in `metrics`: 2,000 pages hold some 60,000 values.
  db.prepare(`
    CREATE TABLE IF NOT EXISTS metrics (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      unit TEXT NOT NULL
    )
  `).run();
  db.prepare(`
    CREATE TABLE IF NOT EXISTS audit_page_metrics (
      page_id INTEGER NOT NULL REFERENCES audit_pages(id) ON DELETE CASCADE,
      metric_ref INTEGER NOT NULL REFERENCES metrics(id),
      value REAL NOT NULL,
      PRIMARY KEY (page_id, metric_ref)
    ) WITHOUT ROWID
  `).run();

  // What a run read about the whole site, one row per audit: robots.txt as
  // served (gzip) with its hash and how the request ended, and every URL the
  // sitemaps list (a gzipped JSON array: 13,000 URLs take about 100 KB, where
  // a row each takes over 1 MB). No row: not stored. See `site-files.ts`.
  db.prepare(`
    CREATE TABLE IF NOT EXISTS audit_site (
      audit_id INTEGER PRIMARY KEY REFERENCES audits(id) ON DELETE CASCADE,
      robots_url TEXT NOT NULL,
      robots_outcome TEXT NOT NULL,
      robots_status INTEGER,
      robots_problem TEXT,
      robots_gzip BLOB,
      robots_hash TEXT,
      robots_truncated INTEGER NOT NULL DEFAULT 0,
      sitemap_urls_gzip BLOB NOT NULL,
      sitemap_total INTEGER NOT NULL,
      sitemap_truncated INTEGER NOT NULL DEFAULT 0,
      sitemap_complete INTEGER NOT NULL,
      sitemap_gaps_json TEXT NOT NULL,
      sitemap_sources_json TEXT NOT NULL
    )
  `).run();

  // One row per page a rule did not pass on: fail, warn or not-measured.
  // `position` repeats the page's, so a rule's first pages come off the index.
  // `addresses_json` has every address of a finding whose details keep only the
  // first few, for Compare alone; NULL when the details have them all.
  db.prepare(`
    CREATE TABLE IF NOT EXISTS audit_findings (
      id INTEGER PRIMARY KEY,
      rule_ref INTEGER NOT NULL REFERENCES audit_rules(id) ON DELETE CASCADE,
      page_id INTEGER NOT NULL REFERENCES audit_pages(id) ON DELETE CASCADE,
      position INTEGER NOT NULL,
      status TEXT NOT NULL,
      score INTEGER NOT NULL,
      reason TEXT,
      message TEXT NOT NULL,
      details_json TEXT,
      addresses_json TEXT
    )
  `).run();

  // The links of each page, one by one (see `link-store.ts`): every linked URL
  // once with what came of it, every distinct link once, and which page
  // carries which, in document order. `verdict` is ok, broken, unverified or
  // not-checked, NULL while the crawl runs. `target_id`, `link_id` and
  // `page_id` of a target name rows of the same audit, which are only ever
  // deleted with it, so they carry no foreign key: checking one per edge
  // would cost a lookup for each of a crawl's hundreds of thousands.
  db.prepare(`
    CREATE TABLE IF NOT EXISTS audit_link_targets (
      id INTEGER PRIMARY KEY,
      audit_id INTEGER NOT NULL REFERENCES audits(id) ON DELETE CASCADE,
      url TEXT NOT NULL,
      internal INTEGER NOT NULL,
      page_id INTEGER,
      verdict TEXT,
      status INTEGER,
      redirects_to TEXT,
      reason TEXT,
      UNIQUE(audit_id, url)
    )
  `).run();
  db.prepare(`
    CREATE TABLE IF NOT EXISTS audit_links (
      id INTEGER PRIMARY KEY,
      audit_id INTEGER NOT NULL REFERENCES audits(id) ON DELETE CASCADE,
      target_id INTEGER NOT NULL,
      type INTEGER NOT NULL,
      flags INTEGER NOT NULL,
      anchor TEXT NOT NULL
    )
  `).run();
  db.prepare(`
    CREATE TABLE IF NOT EXISTS audit_link_edges (
      page_id INTEGER NOT NULL REFERENCES audit_pages(id) ON DELETE CASCADE,
      position INTEGER NOT NULL,
      link_id INTEGER NOT NULL,
      PRIMARY KEY (page_id, position)
    ) WITHOUT ROWID
  `).run();

  // The images, scripts and stylesheets of the pages (see `file-store.ts`):
  // every file once with what came of it, and which pages use it. `verdict` is
  // ok, broken, unverified or not-checked, NULL while the crawl runs. `own`: on
  // the audited site. `bytes` is the file's size and `transfer_bytes` what the
  // server sends for it; `bytes_at_least` is 1 when the file is larger than
  // `bytes`. `source` is where a page names it. `redirects` counts them. NULL is not known, never 0.
  // `page_id` carries no foreign key, as the links' ids do not.
  db.prepare(`
    CREATE TABLE IF NOT EXISTS audit_files (
      id INTEGER PRIMARY KEY,
      audit_id INTEGER NOT NULL REFERENCES audits(id) ON DELETE CASCADE,
      url TEXT NOT NULL,
      kind TEXT NOT NULL,
      source TEXT,
      own INTEGER NOT NULL,
      format TEXT,
      verdict TEXT,
      status INTEGER,
      bytes INTEGER,
      bytes_at_least INTEGER,
      transfer_bytes INTEGER,
      redirects_to TEXT,
      redirects INTEGER,
      redirect_status INTEGER,
      reason TEXT,
      UNIQUE(audit_id, url)
    )
  `).run();
  db.prepare(`
    CREATE TABLE IF NOT EXISTS audit_file_uses (
      file_id INTEGER NOT NULL REFERENCES audit_files(id) ON DELETE CASCADE,
      page_id INTEGER NOT NULL,
      PRIMARY KEY (file_id, page_id)
    ) WITHOUT ROWID
  `).run();

  // Internal Link Score per page of a crawl: too many rows for extras_json
  db.prepare(`
    CREATE TABLE IF NOT EXISTS audit_link_scores (
      audit_id INTEGER NOT NULL REFERENCES audits(id) ON DELETE CASCADE,
      url TEXT NOT NULL,
      score REAL NOT NULL
    )
  `).run();
  db.prepare('CREATE INDEX IF NOT EXISTS idx_audit_link_scores_audit ON audit_link_scores(audit_id)').run();

  // Values a [[custom.extract]] pulled from each page, in page order
  db.prepare(`
    CREATE TABLE IF NOT EXISTS audit_custom_values (
      audit_id INTEGER NOT NULL REFERENCES audits(id) ON DELETE CASCADE,
      extraction TEXT NOT NULL,
      url TEXT NOT NULL,
      position INTEGER NOT NULL,
      value TEXT NOT NULL
    )
  `).run();
  db.prepare('CREATE INDEX IF NOT EXISTS idx_audit_custom_values_audit ON audit_custom_values(audit_id)').run();

  // Aggregated issues, one row per rule with its affected pages. Filled by
  // `db migrate`; a crawl's are read from `audit_rules` and `audit_findings`.
  db.prepare(`
    CREATE TABLE IF NOT EXISTS issues (
      id INTEGER PRIMARY KEY,
      audit_id INTEGER NOT NULL REFERENCES audits(id) ON DELETE CASCADE,
      rule_id TEXT NOT NULL,
      category_id TEXT NOT NULL,
      severity TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT,
      affected_pages_count INTEGER DEFAULT 1,
      affected_pages_json TEXT,
      fix_suggestion TEXT,
      priority_score INTEGER DEFAULT 0
    )
  `).run();

  // Audit comparisons table
  db.prepare(`
    CREATE TABLE IF NOT EXISTS audit_comparisons (
      id INTEGER PRIMARY KEY,
      current_audit_id INTEGER REFERENCES audits(id) ON DELETE CASCADE,
      previous_audit_id INTEGER REFERENCES audits(id) ON DELETE CASCADE,
      domain TEXT NOT NULL,
      score_delta INTEGER NOT NULL,
      category_deltas_json TEXT,
      new_issues_count INTEGER DEFAULT 0,
      fixed_issues_count INTEGER DEFAULT 0,
      compared_at TEXT DEFAULT (datetime('now'))
    )
  `).run();

  // Create indexes
  const indexes = [
    'CREATE INDEX IF NOT EXISTS idx_audits_domain ON audits(domain)',
    'CREATE INDEX IF NOT EXISTS idx_audits_started ON audits(started_at DESC)',
    'CREATE INDEX IF NOT EXISTS idx_audits_score ON audits(overall_score)',
    'CREATE INDEX IF NOT EXISTS idx_audits_status ON audits(status)',
    'CREATE INDEX IF NOT EXISTS idx_categories_audit ON audit_categories(audit_id)',
    'CREATE INDEX IF NOT EXISTS idx_results_audit ON audit_results(audit_id)',
    'CREATE INDEX IF NOT EXISTS idx_results_rule ON audit_results(audit_id, rule_id)',
    'CREATE INDEX IF NOT EXISTS idx_results_status ON audit_results(audit_id, status)',
    'CREATE INDEX IF NOT EXISTS idx_results_page ON audit_results(audit_id, page_url_hash)',
    'CREATE INDEX IF NOT EXISTS idx_issues_audit ON issues(audit_id)',
    'CREATE INDEX IF NOT EXISTS idx_issues_severity ON issues(audit_id, severity)',
    'CREATE INDEX IF NOT EXISTS idx_issues_priority ON issues(audit_id, priority_score DESC)',
    'CREATE INDEX IF NOT EXISTS idx_pages_url ON audit_pages(audit_id, url)',
    'CREATE INDEX IF NOT EXISTS idx_findings_rule ON audit_findings(rule_ref, status, position)',
    'CREATE INDEX IF NOT EXISTS idx_findings_page ON audit_findings(page_id)',
    'CREATE INDEX IF NOT EXISTS idx_link_targets_page ON audit_link_targets(audit_id, page_id)',
    'CREATE INDEX IF NOT EXISTS idx_link_targets_verdict ON audit_link_targets(audit_id, verdict)',
    'CREATE INDEX IF NOT EXISTS idx_links_audit ON audit_links(audit_id)',
    'CREATE INDEX IF NOT EXISTS idx_links_target ON audit_links(target_id)',
    'CREATE INDEX IF NOT EXISTS idx_link_edges_link ON audit_link_edges(link_id)',
    'CREATE INDEX IF NOT EXISTS idx_comparisons_current ON audit_comparisons(current_audit_id)',
    'CREATE INDEX IF NOT EXISTS idx_comparisons_domain ON audit_comparisons(domain)',
  ];

  for (const idx of indexes) {
    db.prepare(idx).run();
  }

  // Columns added after the tables above first shipped. Additive and
  // idempotent, so an older CLI can keep writing to a newer database.
  ensureColumn(db, 'audit_results', 'weight', 'INTEGER');
  ensureColumn(db, 'audits', 'source', 'TEXT');
  ensureColumn(db, 'audits', 'engine_version', 'TEXT');
  ensureColumn(db, 'audits', 'run_json', 'TEXT');
  ensureColumn(db, 'audits', 'extras_json', 'TEXT');
  ensureColumn(db, 'audit_results', 'reason', 'TEXT');
  ensureColumn(db, 'audit_results', 'advisory', 'INTEGER');
  // Who is writing a running audit, and when it last said so: how a run that
  // was killed is told from one still going (see `runs.ts`)
  ensureColumn(db, 'audits', 'writer_pid', 'INTEGER');
  ensureColumn(db, 'audits', 'writer_host', 'TEXT');
  ensureColumn(db, 'audits', 'heartbeat_at', 'TEXT');
  // What the audit has of its pages' links; NULL: stored by a version without them
  ensureColumn(db, 'audits', 'links_state', 'TEXT');
  // The same of its pages' files, and how many were too many to list
  ensureColumn(db, 'audits', 'files_state', 'TEXT');
  ensureColumn(db, 'audits', 'files_left_out', 'INTEGER');
  ensureColumn(db, 'audits', 'files_uncounted', 'INTEGER');
  // Where a page names a file, and whether its size is only a minimum; NULL: not stored
  ensureColumn(db, 'audit_files', 'source', 'TEXT');
  ensureColumn(db, 'audit_files', 'bytes_at_least', 'INTEGER');
  // 1: `audit_pages.inlinks` counts each linking page once. NULL: stored when a
  // page and every URL that redirects to it still counted as pages of their own
  ensureColumn(db, 'audits', 'link_counts', 'INTEGER');
  // NULL on a page stored before the column: not stored, not "none" or "no"
  ensureColumn(db, 'audit_rules', 'pass_more_json', 'TEXT');
  ensureColumn(db, 'audit_pages', 'redirect_target', 'TEXT');
  ensureColumn(db, 'audit_pages', 'in_sitemap', 'INTEGER');
  ensureColumn(db, 'audit_pages', 'render_state', 'TEXT');
  ensureColumn(db, 'audit_pages', 'lcp_ms', 'REAL');
  ensureColumn(db, 'audit_pages', 'cls', 'REAL');
  ensureColumn(db, 'audit_pages', 'inp_ms', 'REAL');
  ensureColumn(db, 'audit_pages', 'fcp_ms', 'REAL');
  ensureColumn(db, 'audit_pages', 'ttfb_ms', 'REAL');
  ensureColumn(db, 'audit_pages', 'tbt_ms', 'REAL');
  ensureColumn(db, 'audit_pages', 'dom_nodes', 'INTEGER');
  ensureColumn(db, 'audit_pages', 'schema_types', 'TEXT');
  ensureColumn(db, 'audit_pages', 'noindex', 'INTEGER');
  ensureColumn(db, 'audit_pages', 'hreflang', 'TEXT');
  ensureColumn(db, 'audit_pages', 'modified_on', 'TEXT');
  ensureColumn(db, 'audit_pages', 'compression', 'TEXT');
  // NULL in a finding stored before the column: whether its details have them all shows in their own count
  ensureColumn(db, 'audit_findings', 'addresses_json', 'TEXT');

  namePorts(db);
}

/**
 * File audits of a site on its own port under that port.
 *
 * Until 9.0 an audit was filed under its hostname alone, so localhost:3000
 * and localhost:4000 shared one history. The start URL has the port, so the
 * name is mended from it. Looked for on every open, not once: an older CLI
 * may still write to this file.
 */
function namePorts(db: Database.Database): void {
  const rows = db
    .prepare("SELECT id, audit_id, domain, start_url FROM audits WHERE start_url GLOB '*://*:[0-9]*'")
    .all() as Array<{ id: number; audit_id: string; domain: string; start_url: string }>;
  const wrong = rows
    .map((row) => ({ ...row, site: domainOf(row.start_url) }))
    .filter((row) => row.site.startsWith(`${row.domain}:`) && /^\d+$/.test(row.site.slice(row.domain.length + 1)));
  if (wrong.length === 0) return;
  try {
    db.transaction(() => {
      const audit = db.prepare('UPDATE audits SET domain = ? WHERE id = ?');
      const comparison = db.prepare('UPDATE audit_comparisons SET domain = ? WHERE current_audit_id = ?');
      for (const row of wrong) {
        audit.run(row.site, row.id);
        comparison.run(row.site, row.id);
      }
    })();
  } catch (error) {
    // Another process is writing: the next open mends them
    if (!/SQLITE_BUSY|SQLITE_READONLY/.test((error as { code?: string }).code ?? '')) throw error;
  }
}

/**
 * Whether a table already has a column.
 */
export function hasColumn(db: Database.Database, table: string, column: string): boolean {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return rows.some((r) => r.name === column);
}

/**
 * Add a column if it is missing.
 *
 * Check-then-alter is not atomic across processes: a CLI and the dashboard
 * opening a fresh file at the same moment can both see the column missing, and
 * the second ALTER then fails with "duplicate column name". That failure means
 * the column exists, which is what we wanted, so it is swallowed. Any other
 * error is real and propagates.
 *
 * @param check - The column-exists probe, injectable so the race can be tested
 */
export function ensureColumn(
  db: Database.Database,
  table: string,
  column: string,
  type: string,
  check: (db: Database.Database, table: string, column: string) => boolean = hasColumn
): void {
  if (check(db, table, column)) return;
  try {
    db.prepare(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`).run();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!/duplicate column name/i.test(message)) throw error;
  }
}

/**
 * Get audits database statistics
 */
export function getAuditsDbStats(db: Database.Database): {
  audits: number;
  categories: number;
  results: number;
  issues: number;
  pages: number;
  comparisons: number;
  dbSizeBytes: number;
} {
  const counts = db
    .prepare(
      `
    SELECT
      (SELECT COUNT(*) FROM audits) as audits,
      (SELECT COUNT(*) FROM audit_categories) as categories,
      (SELECT COUNT(*) FROM audit_results) + (SELECT COUNT(*) FROM audit_findings) as results,
      (SELECT COUNT(*) FROM issues) as issues,
      (SELECT COUNT(*) FROM audit_pages) as pages,
      (SELECT COUNT(*) FROM audit_comparisons) as comparisons
  `
    )
    .get() as {
    audits: number;
    categories: number;
    results: number;
    issues: number;
    pages: number;
    comparisons: number;
  };

  // Get database file size
  const pageCount = db.prepare('PRAGMA page_count').get() as { page_count: number };
  const pageSize = db.prepare('PRAGMA page_size').get() as { page_size: number };
  const dbSizeBytes = (pageCount?.page_count ?? 0) * (pageSize?.page_size ?? 4096);

  return { ...counts, dbSizeBytes };
}
