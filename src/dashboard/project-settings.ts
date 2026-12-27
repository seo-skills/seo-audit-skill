/**
 * A project's configuration, as a run started in the dashboard or the desktop
 * app reads it: the files the CLI reads, checked the way it checks them, at
 * the start of every run, so that an edit applies without a restart.
 *
 * What is not taken from it: the network policy, which no config key sets and
 * the session keeps, and the bounds of a session's run (`RUN_LIMITS`, the
 * hour), which a file cannot raise. What a run asks for itself comes first.
 */
import { configFileWarnings, registryValidationContext } from '../commands/run-config.js';
import { configUsed, enablesEveryRule, fingerprint } from '../config/config-used.js';
import { loadConfig, type LoadedConfig } from '../config/loader.js';
import { auditorOptionsOf } from '../config/run-settings.js';
import { validateConfig } from '../config/validator.js';
// Registers the rules, so that a rule id in the config can be checked
import '../rules/loader.js';
import { AuditError } from '../shared/errors.js';
import { classifyError } from '../shared/classify-error.js';
import { tildePath } from '../shared/tilde-path.js';
import type { AuditRunOptions, ConfigUsed } from '../types.js';
import type { ProjectRun } from './audit-session.js';

/** What a screen shows of the configuration the next run will read */
export interface ProjectSettingsDto {
  /** Null when no seomator.toml was found */
  file: string | null;
  /** The settings in force that are not at their default */
  settings: string[];
  /** Keys the files set that nothing reads */
  warnings: string[];
  /** Why no run can start with it */
  problem: string | null;
  /** Settings the audit that is asked about used, and a run now would not apply */
  lost?: string[];
}

function read(file?: string): { loaded: LoadedConfig; warnings: string[] } {
  const loaded = loadConfig(process.cwd(), {}, file);
  const { errors, warnings } = validateConfig(loaded.config, registryValidationContext('warning'));
  if (errors.length > 0) {
    const [first, ...rest] = errors.map((error) => `${error.path}: ${error.message}`);
    const where = loaded.configPath ? ` (${tildePath(loaded.configPath)})` : '';
    throw new AuditError('config', `Invalid configuration${where}: ${first}${rest.length > 0 ? ` (and ${rest.length} more)` : ''}`, {
      hint: [...rest.map((line) => `- ${line}`), 'Correct it and try again: it is read at the start of every run.'].join('\n'),
    });
  }
  return {
    loaded,
    warnings: [
      ...warnings.filter((warning) => warning.path.startsWith('rule_options')).map((warning) => `${warning.path}: ${warning.message}`),
      ...configFileWarnings(loaded),
    ],
  };
}

/**
 * The configuration of a run that starts now, or null when no file was found
 * and nothing is set: the run then keeps the session's own defaults.
 *
 * @param file - The file to read; without one, the folder's, as the CLI finds it
 * @throws AuditError when it cannot be read or does not mean what it says
 */
export function projectRun(file?: string): ProjectRun | null {
  const { config, configPath } = read(file).loaded;
  const used = configUsed(config, configPath);
  if (!used) return null;
  const all = auditorOptionsOf({ config, flags: {} });
  const { crawler } = config;
  return {
    engine: {
      renderTimeoutMs: all.renderTimeoutMs,
      respectRobots: all.respectRobots,
      urlFilter: all.urlFilter,
      enableRules: all.enableRules,
      disableRules: all.disableRules,
      ruleOptions: all.ruleOptions,
      delayMs: all.delayMs,
      perHostDelayMs: all.perHostDelayMs,
      perHostConcurrency: all.perHostConcurrency,
      respectCrawlDelay: all.respectCrawlDelay,
      maxRetryAfterMs: all.maxRetryAfterMs,
      externalLinks: all.externalLinks,
      custom: all.custom,
    },
    ruleOverrides: config.rules.override ?? {},
    userAgent: crawler.user_agent,
    defaults: {
      maxPages: crawler.max_pages,
      concurrency: crawler.concurrency,
      timeout: crawler.timeout_ms,
      ...(crawler.max_duration_s > 0 && { maxDuration: crawler.max_duration_s }),
      checkSitemapUrls: all.checkSitemapUrls,
      crawlSitemapUrls: all.crawlSitemapUrls,
      includeSubdomains: all.includeSubdomains,
      hosts: all.hosts,
      excludeHosts: all.excludeHosts,
      maxPagesPerHost: all.maxPagesPerHost,
      phoneLayout: all.phoneLayout,
      save: config.output.save,
    },
    used,
  };
}

/** What an audit keeps of how it was run */
export interface EarlierRun {
  run: AuditRunOptions | null;
  extras?: Record<string, unknown> | null;
}

/**
 * The settings an audit used that a run with `now` does not apply. An audit
 * from before the configuration was kept still says some of it: its rule
 * filters, its rule options, and what its results were marked with.
 */
export function settingsLost({ run, extras }: EarlierRun, now: ConfigUsed | undefined): string[] {
  const applied = now?.settings ?? {};
  if (run?.config) {
    return Object.entries(run.config.settings)
      .filter(([name, print]) => applied[name] !== print)
      .map(([name]) => (applied[name] === undefined ? name : `${name} (another value now)`));
  }
  const lost: string[] = [];
  const without = (name: string, print?: string) => {
    if (applied[name] === undefined || (print !== undefined && applied[name] !== print)) lost.push(name);
  };
  if (!enablesEveryRule(run?.enableRules)) without('rules.enable', fingerprint(run!.enableRules));
  if (run?.disableRules?.length) without('rules.disable', fingerprint(run.disableRules));
  for (const [ruleId, mark] of Object.entries((extras?.['overrides'] ?? {}) as Record<string, { priority?: string }>)) {
    if (mark.priority) without(`rules.override.${ruleId}`, fingerprint(mark.priority));
  }
  for (const ruleId of Object.keys(run?.ruleOptions ?? {})) without(`rule_options.${ruleId}`);
  const custom = extras?.['custom'] as { searches?: Array<{ name: string }>; extractions?: Array<{ name: string }> } | undefined;
  for (const { name } of custom?.searches ?? []) without(`custom.search "${name}"`);
  for (const { name } of custom?.extractions ?? []) without(`custom.extract "${name}"`);
  return lost;
}

/** Never throws: a configuration no run can start with is what this is to tell */
export function projectSettings(file?: string, earlier?: EarlierRun | null): ProjectSettingsDto {
  let used: ConfigUsed | undefined;
  let warnings: string[] = [];
  let problem: string | null = null;
  try {
    const { loaded, warnings: found } = read(file);
    warnings = found;
    used = configUsed(loaded.config, loaded.configPath);
  } catch (error) {
    const { message, hint } = classifyError(error);
    problem = [message, hint].filter(Boolean).join('\n');
  }
  return {
    file: used?.file ?? (file ? tildePath(file) : null),
    settings: Object.keys(used?.settings ?? {}),
    warnings,
    problem,
    // A run that cannot start applies nothing; what is wrong comes first
    ...(earlier && !problem && { lost: settingsLost(earlier, used) }),
  };
}
