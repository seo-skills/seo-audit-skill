import chalk from 'chalk';
import * as fs from 'fs';
import {
  migrateJsonToSqlite,
  detectJsonFiles,
  getJsonMigrationStatus,
  restoreFromBackup,
  getProjectsDir,
  getAuditsDbPath,
  getGlobalDir,
} from '../storage/index.js';

export interface DbMigrateOptions {
  dryRun: boolean;
  /** Move the JSON files aside after migrating. Off by default. */
  archive?: boolean;
  /** Accepted for compatibility; not archiving is now the default. */
  noBackup?: boolean;
}

export interface DbStatsOptions {
  verbose: boolean;
}

export interface DbRestoreOptions {
  // No options yet
}

/**
 * Format bytes to human readable string
 */
function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${(bytes / Math.pow(k, i)).toFixed(1)} ${sizes[i]}`;
}

/**
 * Run database migration from JSON to SQLite
 */
export async function runDbMigrate(options: DbMigrateOptions): Promise<void> {
  const baseDir = process.cwd();

  console.log(chalk.blue('SEOmator Database Migration'));
  console.log();

  // Check what needs to be migrated
  const detection = detectJsonFiles(baseDir);

  if (!detection.hasReports) {
    console.log(chalk.yellow('No JSON reports found to migrate (.seomator/reports/*.json).'));
    if (detection.hasCrawls) {
      console.log(chalk.dim('Stored crawls stay in .seomator/crawls, where `seomator analyze` reads them.'));
    }
    console.log();
    return;
  }

  console.log(`Report files to migrate: ${detection.reportCount}`);
  console.log();

  if (options.dryRun) {
    console.log(chalk.yellow('Dry run mode - no changes will be made'));
    console.log();
    console.log('Would migrate to:');
    console.log(`  Reports → ~/.seomator/audits.db`);
    console.log();
    return;
  }

  // Run migration
  console.log('Starting migration...');
  console.log();

  const stats = migrateJsonToSqlite(baseDir, {
    dryRun: false,
    // `--archive` moves the JSON aside; the default leaves it, because
    // `report` still reads `.seomator/reports/*.json`
    backup: options.archive === true,
  });

  // Report results
  console.log(chalk.green('Migration complete!'));
  console.log();
  console.log('Results:');
  console.log(`  Reports migrated: ${stats.reportsMigrated}`);
  console.log(`  Reports skipped: ${stats.reportsSkipped}`);

  if (stats.backupCreated) {
    console.log();
    console.log(chalk.dim('Original JSON files moved to .seomator/reports.bak'));
    console.log(chalk.yellow('Run `seomator db restore` to undo.'));
  } else if (stats.reportsMigrated > 0) {
    console.log();
    console.log(chalk.dim('Original JSON files left in place.'));
  }

  if (stats.reportErrors.length > 0) {
    console.log();
    console.log(chalk.red('Errors:'));
    for (const error of stats.reportErrors) {
      console.log(chalk.red(`  Report: ${error}`));
    }
  }

  console.log();
}

/**
 * Show database statistics
 */
export async function runDbStats(options: DbStatsOptions): Promise<void> {
  console.log(chalk.blue('SEOmator Database Statistics'));
  console.log();

  const globalDir = getGlobalDir();
  const projectsDir = getProjectsDir();
  const auditsDbPath = getAuditsDbPath();

  // Check if directories exist
  if (!fs.existsSync(globalDir)) {
    console.log(chalk.yellow('No SEOmator data found.'));
    console.log(`Expected location: ${globalDir}`);
    console.log();
    return;
  }

  // Written by `db migrate` up to 8.1 and read by nothing; listed so whoever
  // has them knows what they are
  const projects = fs.existsSync(projectsDir)
    ? fs.readdirSync(projectsDir).filter((d) => fs.existsSync(`${projectsDir}/${d}/project.db`))
    : [];
  if (projects.length > 0) {
    console.log(chalk.bold('Project Databases (no longer used, safe to delete):'));
    for (const project of projects) {
      console.log(`  ${projectsDir}/${project}/project.db: ${formatBytes(fs.statSync(`${projectsDir}/${project}/project.db`).size)}`);
    }
    console.log();
  }

  // Audits database
  console.log(chalk.bold('Audits Database:'));

  if (fs.existsSync(auditsDbPath)) {
    const stats = fs.statSync(auditsDbPath);
    console.log(`  Size: ${formatBytes(stats.size)}`);

    if (options.verbose) {
      const { getAuditsDatabase, closeAuditsDatabase } = await import('../storage/audits-db/index.js');
      const db = getAuditsDatabase();
      const dbStats = db.getStats();
      console.log(`  Audits: ${dbStats.audits}`);
      console.log(`  Results: ${dbStats.results}`);
      console.log(`  Pages: ${dbStats.pages}`);
      console.log(`  Comparisons: ${dbStats.comparisons}`);
      closeAuditsDatabase();
    }
  } else {
    console.log('  Not created yet');
  }

  console.log();

  // Link cache
  const linkCachePath = `${globalDir}/link-cache.db`;
  console.log(chalk.bold('Link Cache:'));

  if (fs.existsSync(linkCachePath)) {
    const stats = fs.statSync(linkCachePath);
    console.log(`  Size: ${formatBytes(stats.size)}`);
  } else {
    console.log('  Not created yet');
  }

  console.log();

  // Migration status
  const migrationStatus = getJsonMigrationStatus(process.cwd());
  if (migrationStatus.needsMigration) {
    console.log(chalk.yellow('Pending Migration:'));
    console.log(`  Report files to migrate: ${migrationStatus.reportsToMigrate}`);
    console.log();
    console.log('Run: seomator db migrate');
    console.log();
  }
}

/**
 * Restore from backup (rollback migration)
 */
export async function runDbRestore(_options: DbRestoreOptions): Promise<void> {
  const baseDir = process.cwd();

  console.log(chalk.blue('SEOmator Restore from Backup'));
  console.log();

  const migrationStatus = getJsonMigrationStatus(baseDir);

  if (!migrationStatus.hasBackup) {
    console.log(chalk.yellow('No backup found to restore.'));
    console.log();
    console.log('Backups are created during migration at:');
    console.log('  .seomator/crawls.bak/');
    console.log('  .seomator/reports.bak/');
    console.log();
    return;
  }

  console.log('Restoring original JSON files...');
  console.log();

  const restored = restoreFromBackup(baseDir);

  if (restored) {
    console.log(chalk.green('Backup restored successfully!'));
    console.log();
    console.log('Your original JSON files are back in place.');
    console.log(chalk.dim('Note: SQLite databases were not deleted. You may remove them manually if needed.'));
  } else {
    console.log(chalk.red('Failed to restore backup.'));
  }

  console.log();
}
