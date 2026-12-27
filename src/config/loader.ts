import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { AuditError } from '../shared/errors.js';
import * as TOML from '@iarna/toml';
import type { SeomatorConfig, PartialSeomatorConfig } from './schema.js';
import { getDefaultConfig } from './defaults.js';
import { findUnknownKeys } from './known-keys.js';
import type { ValidationError } from './validator.js';
import { getGlobalSettingsPath, getProjectSettingsPath } from '../storage/paths.js';

/**
 * Deep merge two objects
 */
function deepMerge<T extends object>(target: T, source: Partial<T>): T {
  const result = { ...target };

  for (const key in source) {
    if (source[key] !== undefined) {
      if (
        typeof source[key] === 'object' &&
        source[key] !== null &&
        !Array.isArray(source[key]) &&
        typeof target[key] === 'object' &&
        target[key] !== null &&
        !Array.isArray(target[key])
      ) {
        (result as Record<string, unknown>)[key] = deepMerge(
          target[key] as Record<string, unknown>,
          source[key] as Record<string, unknown>
        );
      } else {
        (result as Record<string, unknown>)[key] = source[key];
      }
    }
  }

  return result;
}

/**
 * Merge partial config with base config
 */
export function mergeConfigs(
  base: SeomatorConfig,
  partial: PartialSeomatorConfig
): SeomatorConfig {
  return deepMerge(base, partial as Partial<SeomatorConfig>);
}

/**
 * Find seomator.toml by searching up directory tree
 */
export function findConfigFile(startDir: string): string | null {
  let currentDir = path.resolve(startDir);
  const homeDir = os.homedir();
  const root = path.parse(currentDir).root;

  while (currentDir !== root) {
    const configPath = path.join(currentDir, 'seomator.toml');

    if (fs.existsSync(configPath)) {
      return configPath;
    }

    // Stop at home directory
    if (currentDir === homeDir) {
      break;
    }

    currentDir = path.dirname(currentDir);
  }

  return null;
}

/**
 * Parse TOML config file
 *
 * @throws AuditError `config-syntax` with the file, line and column when it is
 *         not TOML, `config` when it cannot be read
 */
export function parseConfigFile(filePath: string): PartialSeomatorConfig {
  let content: string;
  try {
    content = fs.readFileSync(filePath, 'utf-8');
  } catch (error) {
    const why = error instanceof Error ? error.message : 'unknown error';
    throw new AuditError('config', `Could not read the config file ${filePath}: ${why}`, { cause: error });
  }
  try {
    return TOML.parse(content) as PartialSeomatorConfig;
  } catch (error) {
    // The parser counts from 0, and puts the position and an excerpt in its message
    const { line, col } = error as { line?: number; col?: number };
    const where = line === undefined || col === undefined ? undefined : { line: line + 1, column: col + 1 };
    const why = (error instanceof Error ? error.message : 'unknown error').split('\n')[0]!.replace(/ at row \d+, col \d+, pos \d+:?\s*$/, '');
    throw new AuditError(
      'config-syntax',
      `Failed to parse ${filePath}${where ? ` at line ${where.line}, column ${where.column}` : ''}: ${why}`,
      { cause: error, details: { file: filePath, ...where } }
    );
  }
}

/**
 * Read a JSON settings file. One that is missing or empty has no settings; one
 * that cannot be read as settings says why in `problem`, so that nobody takes
 * it for an empty one and writes over it.
 */
export function readSettingsFile(filePath: string): { settings: PartialSeomatorConfig; problem?: string } {
  let content: string;
  try {
    content = fs.readFileSync(filePath, 'utf-8');
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) return { settings: {} };
    return { settings: {}, problem: `cannot be read (${error instanceof Error ? error.message : String(error)})` };
  }
  if (content.trim() === '') return { settings: {} };
  try {
    const settings: unknown = JSON.parse(content);
    if (typeof settings === 'object' && settings !== null && !Array.isArray(settings)) return { settings };
    return { settings: {}, problem: 'does not hold a JSON object' };
  } catch (error) {
    // The parser quotes the file in its message, which can be all of it
    const why = (error instanceof Error ? error.message : String(error)).split('\n')[0]!.slice(0, 160);
    return { settings: {}, problem: `is not valid JSON (${why})` };
  }
}

/** One warning per key in a config file that nothing reads, naming the file */
function unknownKeyWarnings(config: PartialSeomatorConfig, filePath: string): ValidationError[] {
  return findUnknownKeys(config).map(({ path: key, message }) => ({ path: key, message: `${message} (${filePath})` }));
}

/** What `loadConfig` read */
export interface LoadedConfig {
  config: SeomatorConfig;
  configPath: string | null;
  /** Keys the files set that nothing reads, and settings files that are damaged. The run goes on; it says so once. */
  warnings: ValidationError[];
}

/**
 * Load complete config with priority:
 * 1. Built-in defaults
 * 2. Global settings (~/.seomator/settings.json)
 * 3. TOML config file (searched up directory tree)
 * 4. Local settings (.seomator/settings.json)
 * 5. CLI overrides (passed as parameter)
 */
export function loadConfig(
  startDir: string = process.cwd(),
  cliOverrides: PartialSeomatorConfig = {},
  explicitConfigPath?: string
): LoadedConfig {
  // Start with defaults
  let config = getDefaultConfig();
  const warnings: ValidationError[] = [];
  const merge = (file: string, settings: PartialSeomatorConfig) => {
    warnings.push(...unknownKeyWarnings(settings, file));
    config = mergeConfigs(config, settings);
  };

  const mergeSettings = (file: string) => {
    const { settings, problem } = readSettingsFile(file);
    if (problem) warnings.push({ path: file, message: `${problem}, so none of its settings are used. Fix it, or delete it to start over` });
    merge(file, settings);
  };

  // Merge global settings
  mergeSettings(getGlobalSettingsPath());

  // `--config <path>` names a file instead of searching for one. A path that
  // does not exist is an error rather than a silent fall back to the search:
  // a typo would otherwise audit with defaults and report nothing unusual,
  // which is how the flag behaved when it was accepted and ignored entirely.
  if (explicitConfigPath !== undefined) {
    const resolved = path.resolve(startDir, explicitConfigPath);
    if (!fs.existsSync(resolved)) {
      throw new AuditError('config', `Config file not found: ${explicitConfigPath}`);
    }
    merge(resolved, parseConfigFile(resolved));
    mergeSettings(getProjectSettingsPath(startDir));
    config = mergeConfigs(config, cliOverrides);
    return { config, configPath: resolved, warnings };
  }

  // Find and merge TOML config
  const configPath = findConfigFile(startDir);
  if (configPath) {
    merge(configPath, parseConfigFile(configPath));
  }

  // Merge local project settings
  mergeSettings(getProjectSettingsPath(startDir));

  // Merge CLI overrides
  config = mergeConfigs(config, cliOverrides);

  return { config, configPath, warnings };
}
