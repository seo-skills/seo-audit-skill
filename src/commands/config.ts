import chalk from 'chalk';
import * as fs from 'fs';
import { loadConfig, findConfigFile, writeSettingsFile, validateConfig } from '../config/index.js';
import { getGlobalSettingsPath, getProjectSettingsPath, getGlobalDir } from '../storage/index.js';
import { getDefaultConfig } from '../config/defaults.js';
import type { PartialSeomatorConfig } from '../config/schema.js';
import { loadAllRules } from '../rules/loader.js';
import { getAllRules, getRuleById } from '../rules/registry.js';
import { didYouMeanKey, refuseKey, UPDATE_KEY } from '../config/known-keys.js';
import { writeFailure } from '../shared/errors.js';
import { classifyError } from '../shared/classify-error.js';
import { configFileWarnings, registryValidationContext } from './run-config.js';
import { emitCommandError } from './machine-error.js';
import { parseConfigFile, readSettingsFile, type LoadedConfig } from '../config/loader.js';

export interface ConfigOptions {
  global: boolean;
  local: boolean;
  list: boolean;
  /** `validate` only: check this file instead of searching for seomator.toml */
  config?: string;
  /** `validate` only: print the result as JSON on stdout */
  json?: boolean;
  /** Setting a value: replace a settings file that cannot be read, keeping it as a .bak */
  force?: boolean;
}

function getNestedValue(obj: Record<string, unknown>, path: string): unknown {
  const parts = path.split('.');
  let current: unknown = obj;

  for (const part of parts) {
    if (current === null || typeof current !== 'object') {
      return undefined;
    }
    current = (current as Record<string, unknown>)[part];
  }

  return current;
}

function setNestedValue(obj: Record<string, unknown>, path: string, value: unknown): void {
  const parts = path.split('.');
  let current = obj;

  for (let i = 0; i < parts.length - 1; i++) {
    const part = parts[i];
    if (!(part in current) || typeof current[part] !== 'object') {
      current[part] = {};
    }
    current = current[part] as Record<string, unknown>;
  }

  current[parts[parts.length - 1]] = value;
}

/**
 * What another config file does to the value just written: the order is global
 * settings, seomator.toml, local settings, and a later one wins. Null when no
 * other file sets the key, or sets it to the same.
 */
function precedenceNote(baseDir: string, key: string, written: unknown, global: boolean): string | null {
  const read = (config: PartialSeomatorConfig) => getNestedValue(config as Record<string, unknown>, key);
  const differs = (value: unknown) => value !== undefined && JSON.stringify(value) !== JSON.stringify(written);
  const configPath = findConfigFile(baseDir);
  const inToml = configPath ? read(parseConfigFile(configPath)) : undefined;
  if (!global) {
    return differs(inToml) ? `${configPath} sets ${key} = ${JSON.stringify(inToml)}. The local setting wins over it.` : null;
  }
  const localPath = getProjectSettingsPath(baseDir);
  const inLocal = read(readSettingsFile(localPath).settings);
  const [file, value] = inLocal !== undefined ? [localPath, inLocal] : [configPath, inToml];
  return differs(value) ? `${file} sets ${key} = ${JSON.stringify(value)}, which wins over the global setting in this folder.` : null;
}

/** Move a file aside as `<file>.bak`, or the first free `.bak2`, `.bak3`: an earlier backup is somebody's too */
function keepBackup(file: string): string {
  let backup = `${file}.bak`;
  for (let i = 2; fs.existsSync(backup); i++) backup = `${file}.bak${i}`;
  fs.renameSync(file, backup);
  return backup;
}

/** The merged config, with the keys nothing reads and damaged settings files named on stderr */
function loadAndWarn(baseDir: string): LoadedConfig {
  const loaded = loadConfig(baseDir);
  for (const warning of configFileWarnings(loaded)) console.error(chalk.yellow(`Config warning: ${warning}`));
  return loaded;
}

function parseValue(value: string): unknown {
  // Try to parse as JSON
  try {
    return JSON.parse(value);
  } catch {
    // Return as string
    return value;
  }
}

/**
 * Handle 'config validate' subcommand
 *
 * Runs the same checks `audit`, `analyze` and `mcp` run before they start,
 * rule ids included, so a CI job can check a config without auditing.
 * Problems go to stderr and exit 2, the code for a config failure; `--json`
 * puts the result on stdout for a script to read.
 */
async function runConfigValidate(options: ConfigOptions): Promise<void> {
  const baseDir = process.cwd();
  let loaded;
  try {
    loaded = loadConfig(baseDir, {}, options.config);
  } catch (error) {
    const { code, message, details } = classifyError(error);
    if (options.json) {
      // `code`, and for a syntax error the line and column, beside the message
      const { file, ...where } = (details ?? {}) as { file?: string; line?: number; column?: number };
      console.log(
        JSON.stringify({ valid: false, configPath: file ?? options.config ?? null, errors: [{ path: '', message, code, ...where }], warnings: [] }, null, 2)
      );
    } else {
      console.error(chalk.red('\u2717 ') + message);
    }
    process.exitCode = 2;
    return;
  }
  const { config, configPath } = loaded;

  await loadAllRules();
  const result = validateConfig(config, registryValidationContext('error'));
  result.warnings.push(...loaded.warnings);

  if (options.json) {
    console.log(JSON.stringify({ valid: result.valid, configPath, errors: result.errors, warnings: result.warnings }, null, 2));
    if (!result.valid) process.exitCode = 2;
    return;
  }

  console.error(chalk.blue('Validating configuration...'));
  console.error(`Config file: ${configPath ?? '(using defaults)'}`);
  console.error();

  for (const error of result.errors) {
    console.error(chalk.red('\u2717 ') + chalk.red(error.path) + ': ' + error.message);
    if (error.value !== undefined) console.error('  Value: ' + JSON.stringify(error.value));
  }
  for (const warning of result.warnings) {
    console.error(chalk.yellow('\u26A0 ') + chalk.yellow(warning.path) + ': ' + warning.message);
    if (warning.value !== undefined) console.error('  Value: ' + JSON.stringify(warning.value));
  }

  if (!result.valid) {
    console.error();
    console.error(chalk.red(`\u2717 Configuration has ${result.errors.length} ${result.errors.length === 1 ? 'error' : 'errors'}`));
    process.exitCode = 2;
    return;
  }
  console.log(chalk.green('\u2713 ') + (result.warnings.length > 0 ? 'Configuration is valid (with warnings)' : 'Configuration is valid.'));
}

/**
 * Handle 'config show' subcommand
 * Shows the fully merged configuration with source information
 */
async function runConfigShow(): Promise<void> {
  const baseDir = process.cwd();
  const { config, configPath } = loadAndWarn(baseDir);

  console.log(chalk.blue('Merged Configuration'));
  console.log(chalk.blue('='.repeat(50)));
  console.log();

  // Show config sources
  console.log(chalk.bold('Sources (in priority order):'));
  console.log('  1. Built-in defaults');

  const globalSettingsPath = getGlobalSettingsPath();
  if (fs.existsSync(globalSettingsPath)) {
    console.log(chalk.green('  2. Global settings: ') + globalSettingsPath);
  } else {
    console.log(chalk.gray('  2. Global settings: (not found)'));
  }

  if (configPath) {
    console.log(chalk.green('  3. TOML config: ') + configPath);
  } else {
    console.log(chalk.gray('  3. TOML config: (not found)'));
  }

  const projectSettingsPath = getProjectSettingsPath(baseDir);
  if (fs.existsSync(projectSettingsPath)) {
    console.log(chalk.green('  4. Local settings: ') + projectSettingsPath);
  } else {
    console.log(chalk.gray('  4. Local settings: (not found)'));
  }

  console.log();
  console.log(chalk.bold('Configuration:'));
  console.log();
  console.log(JSON.stringify(config, null, 2));
}

/**
 * Handle 'config path' subcommand
 * Shows paths to all config files and whether they exist
 */
async function runConfigPath(): Promise<void> {
  const baseDir = process.cwd();

  console.log(chalk.blue('Configuration Paths'));
  console.log(chalk.blue('='.repeat(50)));
  console.log();

  // Global directory
  const globalDir = getGlobalDir();
  console.log(chalk.bold('Global directory:'));
  console.log('  ' + globalDir);
  if (fs.existsSync(globalDir)) {
    console.log(chalk.green('  (exists)'));
  } else {
    console.log(chalk.gray('  (does not exist)'));
  }
  console.log();

  // Global settings
  const globalSettingsPath = getGlobalSettingsPath();
  console.log(chalk.bold('Global settings:'));
  console.log('  ' + globalSettingsPath);
  if (fs.existsSync(globalSettingsPath)) {
    console.log(chalk.green('  (exists)'));
  } else {
    console.log(chalk.gray('  (does not exist)'));
  }
  console.log();

  // TOML config file (searched up tree)
  const configPath = findConfigFile(baseDir);
  console.log(chalk.bold('TOML config file:'));
  if (configPath) {
    console.log('  ' + configPath);
    console.log(chalk.green('  (exists)'));
  } else {
    console.log(chalk.gray('  (not found in directory tree)'));
  }
  console.log();

  // Local project settings
  const projectSettingsPath = getProjectSettingsPath(baseDir);
  console.log(chalk.bold('Local settings:'));
  console.log('  ' + projectSettingsPath);
  if (fs.existsSync(projectSettingsPath)) {
    console.log(chalk.green('  (exists)'));
  } else {
    console.log(chalk.gray('  (does not exist)'));
  }
}

export async function runConfig(key: string | undefined, value: string | undefined, options: ConfigOptions): Promise<void> {
  const baseDir = process.cwd();

  // Handle subcommands
  if (key === 'validate') {
    return runConfigValidate(options);
  }

  if (key === 'show') {
    return runConfigShow();
  }

  if (key === 'path') {
    return runConfigPath();
  }

  const { config, configPath } = loadAndWarn(baseDir);

  if (options.list || (!key && !value)) {
    // Show all config
    console.log(chalk.blue('Current configuration:'));
    console.log();

    if (configPath) {
      console.log(`Config file: ${configPath}`);
    } else {
      console.log('Config file: (using defaults)');
    }
    console.log();
    console.log(JSON.stringify(config, null, 2));
    return;
  }

  if (key && !value) {
    // Get specific value
    const currentValue = getNestedValue(config as unknown as Record<string, unknown>, key);

    if (currentValue === undefined) {
      const suggestion = didYouMeanKey(key);
      console.error(chalk.red(`Key not found: ${key}${suggestion && '.'}`) + suggestion);
      process.exitCode = 1;
      return;
    }

    console.log(JSON.stringify(currentValue, null, 2));
    return;
  }

  if (key && value) {
    // The update check belongs to this machine, not to a project: a setting in
    // a repo would switch it off for everyone who clones it
    if (key === 'update' || key.startsWith('update.')) {
      if (!options.global) {
        console.error(chalk.red(`${key} is a global setting.`) + ` Run: seomator config ${key} ${value} --global`);
        process.exitCode = 2;
        return;
      }
      if (key !== UPDATE_KEY || !['true', 'false'].includes(value)) {
        console.error(chalk.red(`Unknown update setting: ${key} = ${value}.`) + ' The only one is update.check, true or false.');
        process.exitCode = 2;
        return;
      }
    }

    let parsedValue = parseValue(value);
    // `project.name 2026` is a name, not a number
    if (typeof parsedValue !== 'string' && typeof getNestedValue(getDefaultConfig() as unknown as Record<string, unknown>, key) === 'string') {
      parsedValue = value;
    }
    if (key !== UPDATE_KEY) {
      await loadAllRules();
      const refused = refuseKey(key, parsedValue, {
        ruleIds: getAllRules().map((rule) => rule.id),
        optionsOf: (ruleId) => Object.keys(getRuleById(ruleId)?.options ?? {}),
      });
      if (refused) {
        emitCommandError({
          json: options.json === true,
          code: 'unknown-key',
          message: refused,
          hint: 'Nothing was written. `seomator config` lists every key.',
          exitCode: 2,
        });
        return;
      }

      // A value no run would accept is refused here, not at the next audit
      const alone: Record<string, unknown> = {};
      setNestedValue(alone, key, parsedValue);
      const { errors } = validateConfig(alone as PartialSeomatorConfig, registryValidationContext('error'));
      if (errors.length > 0) {
        emitCommandError({
          json: options.json === true,
          code: 'config-invalid',
          message: `${errors.map((error) => error.message).join('; ')}. Got ${JSON.stringify(parsedValue)}.`,
          hint: `Nothing was written.${Array.isArray(getNestedValue(getDefaultConfig() as unknown as Record<string, unknown>, key)) ? ` A list is written in quotes: seomator config ${key} '["one", "two"]'` : ''}`,
          exitCode: 2,
        });
        return;
      }
    }

    // Set value
    const settingsPath = options.global
      ? getGlobalSettingsPath()
      : getProjectSettingsPath(baseDir);

    // Load existing settings
    const existing = readSettingsFile(settingsPath);
    const settings = existing.settings as Record<string, unknown>;
    let backup: string | null = null;
    if (existing.problem) {
      // Writing now would replace whatever the file holds with this one key
      if (!options.force) {
        emitCommandError({
          json: options.json === true,
          code: 'config-syntax',
          message: `${settingsPath} ${existing.problem}.`,
          hint: 'Nothing was written. Fix the file or delete it, or add --force to start a new one and keep this one as a .bak.',
          exitCode: 2,
        });
        return;
      }
      try {
        backup = keepBackup(settingsPath);
      } catch (error) {
        throw writeFailure(settingsPath, error);
      }
    }

    // Set the value
    setNestedValue(settings, key, parsedValue);

    // Write settings
    try {
      writeSettingsFile(settingsPath, settings);
    } catch (error) {
      throw writeFailure(settingsPath, error);
    }

    if (backup) console.error(chalk.yellow(`The damaged file is kept as ${backup}`));
    const scope = options.global ? 'global' : 'local';
    console.log(chalk.green(`Set ${key} = ${JSON.stringify(parsedValue)} (${scope})`));
    if (key !== UPDATE_KEY) {
      const note = precedenceNote(baseDir, key, parsedValue, options.global);
      if (note) console.error(chalk.yellow(`Note: ${note}`));
    }
  }
}
