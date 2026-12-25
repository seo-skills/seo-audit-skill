import * as fs from 'fs';
import * as path from 'path';
import { getCrawlsDir, getReportsDir, extractDomain } from '../paths.js';
import { getAuditsDatabase } from '../audits-db/index.js';
import { isCrawlFile } from '../crawl-store.js';
import type { StoredReport } from '../report-store.js';
import type { InsertCategoryInput, InsertResultInput } from '../types.js';
import type { AuditsDatabase } from '../audits-db/index.js';

/**
 * Migration result
 */
export interface MigrationStats {
  reportsMigrated: number;
  reportsSkipped: number;
  reportErrors: string[];
  backupCreated: boolean;
}

/**
 * Count the JSON files older versions left in a working directory.
 *
 * Only reports move into the database. A stored crawl stays a file: `analyze`
 * reads it from there. Up to 8.1 a copy also went to
 * `projects/<domain>/project.db`, which no command ever read back.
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

/**
 * Migrate a single report file to SQLite
 */
function migrateReport(
  filePath: string,
  auditsDb: AuditsDatabase
): { success: boolean; skipped?: boolean; error?: string } {
  try {
    const content = fs.readFileSync(filePath, 'utf-8');
    const report: StoredReport = JSON.parse(content);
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
    reportsMigrated: 0,
    reportsSkipped: 0,
    reportErrors: [],
    backupCreated: false,
  };

  const reportsDir = getReportsDir(baseDir);

  // Dry run - just count files
  if (options.dryRun) {
    const detection = detectJsonFiles(baseDir);
    stats.reportsMigrated = detection.reportCount;
    return stats;
  }

  if (fs.existsSync(reportsDir)) {
    const auditsDb = getAuditsDatabase();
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

    // Archiving is opt-in: `report` still reads `.seomator/reports/*.json`
    // through listReports()/loadReport() alongside the audits database
    if (options.backup === true && stats.reportsMigrated > 0) {
      if (backupDirectory(reportsDir)) {
        stats.backupCreated = true;
      }
    }
  }

  return stats;
}

/**
 * Check migration status
 */
export function getMigrationStatus(baseDir: string): {
  needsMigration: boolean;
  reportsToMigrate: number;
  hasBackup: boolean;
} {
  const detection = detectJsonFiles(baseDir);
  const crawlsBackup = fs.existsSync(`${getCrawlsDir(baseDir)}.bak`);
  const reportsBackup = fs.existsSync(`${getReportsDir(baseDir)}.bak`);

  return {
    needsMigration: detection.hasReports,
    reportsToMigrate: detection.reportCount,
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
