import * as fs from 'fs';
import * as path from 'path';
import { getAuditsDbPath, getCrawlsDir, getProjectsDir, getReportsDir, extractDomain } from '../paths.js';
import { openDatabase } from '../open-database.js';
import { readJsonFile } from '../utils/json-file.js';
import { ProjectDatabase } from '../project-db/index.js';
import { getAuditsDatabase } from '../audits-db/index.js';
import { isCrawlFile, openCrawlFile, type StoredPage } from '../crawl-store.js';
import type { StoredReport } from '../report-store.js';
import type { InsertPageInput, InsertCategoryInput, InsertResultInput } from '../types.js';
import type { AuditsDatabase } from '../audits-db/index.js';

/**
 * Migration result
 */
export interface MigrationStats {
  crawlsMigrated: number;
  crawlsSkipped: number;
  crawlErrors: string[];
  reportsMigrated: number;
  reportsSkipped: number;
  reportErrors: string[];
  backupCreated: boolean;
}

/**
 * Detect if there are JSON files to migrate
 */
export function detectJsonFiles(baseDir: string): {
  hasCrawls: boolean;
  hasReports: boolean;
  crawlCount: number;
  reportCount: number;
} {
  const crawlsDir = getCrawlsDir(baseDir);
  const reportsDir = getReportsDir(baseDir);

  let crawlCount = 0;
  let reportCount = 0;

  if (fs.existsSync(crawlsDir)) {
    crawlCount = fs.readdirSync(crawlsDir).filter(isCrawlFile).length;
  }

  if (fs.existsSync(reportsDir)) {
    reportCount = fs.readdirSync(reportsDir).filter(f => f.endsWith('.json')).length;
  }

  return {
    hasCrawls: crawlCount > 0,
    hasReports: reportCount > 0,
    crawlCount,
    reportCount,
  };
}

/**
 * Backup a directory by renaming it with .bak suffix
 */
function backupDirectory(dir: string): boolean {
  if (!fs.existsSync(dir)) {
    return false;
  }

  const backupDir = `${dir}.bak`;

  // Remove existing backup if present
  if (fs.existsSync(backupDir)) {
    fs.rmSync(backupDir, { recursive: true, force: true });
  }

  fs.renameSync(dir, backupDir);
  return true;
}

/** Pages inserted per statement batch while migrating a crawl */
const PAGE_BATCH = 100;

/**
 * Convert stored page to insert input
 */
function pageToInsertInput(page: StoredPage): InsertPageInput {
  return {
    url: page.url,
    statusCode: page.status,
    depth: page.depth,
    html: page.html,
    headers: page.headers,
    loadTimeMs: page.loadTime,
    cwv: page.cwv ? {
      lcp: page.cwv.lcp,
      cls: page.cwv.cls,
      inp: page.cwv.inp,
      fcp: page.cwv.fcp,
      ttfb: page.cwv.ttfb,
    } : undefined,
  };
}

/**
 * Migrate a single crawl file to SQLite
 */
function migrateCrawl(
  filePath: string,
  projectDbs: Map<string, ProjectDatabase>
): { success: boolean; skipped?: boolean; error?: string } {
  try {
    // Either format; a line-per-page crawl is read and inserted page by page
    const crawl = openCrawlFile(filePath);

    // Extract domain from URL
    const domain = extractDomain(crawl.url);

    // Get or create project database
    let projectDb = projectDbs.get(domain);
    if (!projectDb) {
      projectDb = new ProjectDatabase(domain);
      projectDbs.set(domain, projectDb);
    }

    // Get or create project
    projectDb.getOrCreateProject(crawl.project);

    // Already migrated. Re-running the migration reported this as
    // "UNIQUE constraint failed: crawls.crawl_id" under a green "Migration
    // complete!", which reads like a broken database rather than a no-op.
    // Only a completed import counts: one left part-way is imported again.
    const existing = projectDb.getCrawl(crawl.id);
    if (existing?.status === 'completed') {
      return { success: true, skipped: true };
    }

    // One transaction: a file that cannot be read to its end (a damaged
    // line) leaves nothing behind, never a part of the crawl that a later
    // run would take for migrated
    projectDb.getDb().transaction(() => {
      if (existing) projectDb.deleteCrawl(crawl.id);
      const dbCrawl = projectDb.createCrawl({
        crawlId: crawl.id,
        startUrl: crawl.url,
        config: crawl.config,
      });

      // Insert pages, a batch at a time
      let batch: InsertPageInput[] = [];
      for (const page of crawl.pages()) {
        batch.push(pageToInsertInput(page));
        if (batch.length === PAGE_BATCH) {
          projectDb.insertPages(dbCrawl.id, batch);
          batch = [];
        }
      }
      if (batch.length > 0) projectDb.insertPages(dbCrawl.id, batch);

      projectDb.completeCrawl(crawl.id, {
        totalPages: crawl.stats?.totalPages ?? crawl.pageCount,
        duration: crawl.stats?.duration ?? 0,
        errorCount: crawl.stats?.errorCount ?? 0,
      });
    })();

    return { success: true };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Migrate a single report file to SQLite
 */
function migrateReport(
  filePath: string,
  auditsDb: AuditsDatabase
): { success: boolean; skipped?: boolean; error?: string } {
  try {
    const report = readJsonFile(filePath) as StoredReport;
    // Already moved by an earlier run, which leaves the file in place
    if (auditsDb.getAudit(report.id)) return { success: true, skipped: true };

    // Extract domain from URL
    const domain = extractDomain(report.url);

    // Create audit record
    const audit = auditsDb.createAudit({
      auditId: report.id,
      domain,
      projectName: report.project,
      crawlId: report.crawlId || undefined,
      startUrl: report.url,
      config: report.config,
    });

    // Insert category results
    if (report.categoryResults && report.categoryResults.length > 0) {
      const categoryInputs: InsertCategoryInput[] = report.categoryResults.map(cat => ({
        categoryId: cat.categoryId,
        categoryName: cat.categoryId, // Legacy format doesn't have name
        score: cat.score,
        weight: 100 / report.categoryResults.length, // Approximate weight
        passCount: cat.passCount,
        warnCount: cat.warnCount,
        failCount: cat.failCount,
      }));

      auditsDb.insertCategories(audit.id, categoryInputs);

      // Insert rule results
      const resultInputs: InsertResultInput[] = [];
      for (const cat of report.categoryResults) {
        if (cat.results) {
          for (const result of cat.results) {
            resultInputs.push({
              categoryId: cat.categoryId,
              ruleId: result.ruleId,
              ruleName: result.ruleId, // Legacy format uses ruleId as name
              pageUrl: report.url,
              status: result.status,
              score: result.score,
              message: result.message,
              details: result.details,
            });
          }
        }
      }

      if (resultInputs.length > 0) {
        auditsDb.insertResults(audit.id, resultInputs);
      }
    }

    // Complete the audit
    auditsDb.completeAudit(report.id, {
      overallScore: report.overallScore,
      totalRules: report.stats?.totalRules ?? 0,
      passedCount: report.stats?.passed ?? 0,
      warningCount: report.stats?.warnings ?? 0,
      failedCount: report.stats?.failed ?? 0,
      pagesAudited: 1,
    });

    // Generate issues from results
    auditsDb.generateIssuesFromResults(audit.id);

    return { success: true };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Migrate all JSON files to SQLite
 *
 * @param baseDir - Base directory to scan
 * @param options - Migration options
 * @returns Migration statistics
 */
export function migrateJsonToSqlite(
  baseDir: string,
  options: {
    dryRun?: boolean;
    backup?: boolean;
  } = {}
): MigrationStats {
  const stats: MigrationStats = {
    crawlsMigrated: 0,
    crawlsSkipped: 0,
    crawlErrors: [],
    reportsMigrated: 0,
    reportsSkipped: 0,
    reportErrors: [],
    backupCreated: false,
  };

  const crawlsDir = getCrawlsDir(baseDir);
  const reportsDir = getReportsDir(baseDir);

  // Dry run - just count files
  if (options.dryRun) {
    const detection = detectJsonFiles(baseDir);
    stats.crawlsMigrated = detection.crawlCount;
    stats.reportsMigrated = detection.reportCount;
    return stats;
  }

  // Track project databases for reuse
  const projectDbs = new Map<string, ProjectDatabase>();

  try {
    // Migrate crawls
    if (fs.existsSync(crawlsDir)) {
      const crawlFiles = fs.readdirSync(crawlsDir)
        .filter(isCrawlFile)
        .map(f => path.join(crawlsDir, f));

      for (const filePath of crawlFiles) {
        const result = migrateCrawl(filePath, projectDbs);
        if (result.skipped) {
          stats.crawlsSkipped++;
        } else if (result.success) {
          stats.crawlsMigrated++;
        } else {
          stats.crawlErrors.push(`${path.basename(filePath)}: ${result.error}`);
        }
      }

      // Archiving is opt-in, not the default. `analyze` reads
      // `.seomator/crawls/*.json` and nothing reads a crawl back out of
      // project.db, so renaming the directory to `.bak` made every stored
      // crawl unreachable — while `db stats` recommended running this.
      if (options.backup === true && stats.crawlsMigrated > 0) {
        if (backupDirectory(crawlsDir)) {
          stats.backupCreated = true;
        }
      }
    }

    // Get audits database
    const auditsDb = getAuditsDatabase();

    // Migrate reports
    if (fs.existsSync(reportsDir)) {
      const reportFiles = fs.readdirSync(reportsDir)
        .filter(f => f.endsWith('.json'))
        .map(f => path.join(reportsDir, f));

      for (const filePath of reportFiles) {
        const result = migrateReport(filePath, auditsDb);
        if (result.skipped) {
          stats.reportsSkipped++;
        } else if (result.success) {
          stats.reportsMigrated++;
        } else {
          stats.reportErrors.push(`${path.basename(filePath)}: ${result.error}`);
        }
      }

      // Backup reports directory
      // Same reason as crawls: `report` still reads `.seomator/reports/*.json`
      // through listReports()/loadReport() alongside the audits database.
      if (options.backup === true && stats.reportsMigrated > 0) {
        if (backupDirectory(reportsDir)) {
          stats.backupCreated = true;
        }
      }
    }
  } finally {
    // Close all project databases
    for (const db of projectDbs.values()) {
      db.close();
    }
  }

  return stats;
}

/** The values one query of a database file answers; none when the file is missing or cannot be read */
function valuesIn(file: string, sql: string): string[] {
  if (!fs.existsSync(file)) return [];
  try {
    const db = openDatabase(file, { readonly: true, fileMustExist: true });
    try {
      return db.prepare(sql).pluck().all() as string[];
    } finally {
      db.close();
    }
  } catch {
    return [];
  }
}

/** The names of the files in `dir` whose id (the name without its extension) is not in `known` */
function filesNotIn(dir: string, isOne: (name: string) => boolean, known: ReadonlySet<string>): number {
  if (!fs.existsSync(dir)) return 0;
  return fs.readdirSync(dir).filter((name) => isOne(name) && !known.has(name.replace(/\.jsonl?$/, ''))).length;
}

/**
 * Check migration status. A file imported before stays where it is, because
 * `analyze` and `report` read it there, and is not counted again. Reads the
 * databases without creating one.
 */
export function getMigrationStatus(baseDir: string): {
  needsMigration: boolean;
  crawlsToMigrate: number;
  reportsToMigrate: number;
  hasBackup: boolean;
} {
  const projects = getProjectsDir();
  const crawls = new Set(
    (fs.existsSync(projects) ? fs.readdirSync(projects) : []).flatMap((domain) =>
      valuesIn(path.join(projects, domain, 'project.db'), "SELECT crawl_id FROM crawls WHERE status = 'completed'")
    )
  );
  const audits = new Set(valuesIn(getAuditsDbPath(), 'SELECT audit_id FROM audits'));
  const crawlsToMigrate = filesNotIn(getCrawlsDir(baseDir), isCrawlFile, crawls);
  const reportsToMigrate = filesNotIn(getReportsDir(baseDir), (name) => name.endsWith('.json'), audits);
  const crawlsBackup = fs.existsSync(`${getCrawlsDir(baseDir)}.bak`);
  const reportsBackup = fs.existsSync(`${getReportsDir(baseDir)}.bak`);

  return {
    needsMigration: crawlsToMigrate + reportsToMigrate > 0,
    crawlsToMigrate,
    reportsToMigrate,
    hasBackup: crawlsBackup || reportsBackup,
  };
}

/**
 * Restore from backup (rollback migration)
 */
export function restoreFromBackup(baseDir: string): boolean {
  const crawlsDir = getCrawlsDir(baseDir);
  const reportsDir = getReportsDir(baseDir);
  const crawlsBackup = `${crawlsDir}.bak`;
  const reportsBackup = `${reportsDir}.bak`;

  let restored = false;

  if (fs.existsSync(crawlsBackup)) {
    if (fs.existsSync(crawlsDir)) {
      fs.rmSync(crawlsDir, { recursive: true, force: true });
    }
    fs.renameSync(crawlsBackup, crawlsDir);
    restored = true;
  }

  if (fs.existsSync(reportsBackup)) {
    if (fs.existsSync(reportsDir)) {
      fs.rmSync(reportsDir, { recursive: true, force: true });
    }
    fs.renameSync(reportsBackup, reportsDir);
    restored = true;
  }

  return restored;
}
