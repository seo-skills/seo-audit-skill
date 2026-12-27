/**
 * Which configuration a run used, in the form its audit keeps: the file, and
 * each setting that was not at its default, with a fingerprint of its value.
 *
 * A fingerprint is enough to tell a later run that a setting is missing or has
 * another value. The values stay in the file: an exclude pattern or a custom
 * check may name what its owner does not put in a report.
 */
import { createHash } from 'node:crypto';
import type { ConfigUsed } from '../types.js';
import { tildePath } from '../shared/tilde-path.js';
import { getDefaultConfig } from './defaults.js';
import type { SeomatorConfig } from './schema.js';

/**
 * `[crawler]` keys a run's findings depend on. The page limit, the hosts and
 * the other options a run is asked for are in its profile already, by value.
 */
const CRAWLER_KEYS = [
  'include',
  'exclude',
  'allow_query_params',
  'drop_query_prefixes',
  'respect_robots',
  'respect_crawl_delay',
  'delay_ms',
  'per_host_delay_ms',
  'per_host_concurrency',
  'max_retry_after_ms',
  'render_timeout_ms',
  'user_agent',
] as const;

const LINK_KEYS = ['enabled', 'cache_ttl_days', 'timeout_ms', 'concurrency'] as const;

/** Keys sorted at every level, so that the order they were written in does not count */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, one]) => [key, canonical(one)]));
}

export const fingerprint = (value: unknown): string =>
  createHash('sha256').update(JSON.stringify(canonical(value)) ?? '').digest('hex').slice(0, 8);

/** `rules.enable` as "every rule" has two spellings */
export const enablesEveryRule = (enable: readonly string[] | undefined): boolean => !enable?.length || enable.includes('*');

/** Every setting that is not at its default, by the name the config file gives it */
export function settingsInForce(config: SeomatorConfig): Record<string, string> {
  const defaults = getDefaultConfig();
  const settings: Record<string, string> = {};
  const note = (name: string, value: unknown, fallback?: unknown) => {
    const print = fingerprint(value);
    if (print !== fingerprint(fallback)) settings[name] = print;
  };
  for (const key of CRAWLER_KEYS) note(`crawler.${key}`, config.crawler[key], defaults.crawler[key]);
  if (!enablesEveryRule(config.rules.enable)) note('rules.enable', config.rules.enable);
  if (config.rules.disable.length > 0) note('rules.disable', config.rules.disable);
  for (const [ruleId, { priority }] of Object.entries(config.rules.override ?? {})) {
    // `fail_ci` is for the exit code, which moves nothing in a report
    if (priority) note(`rules.override.${ruleId}`, priority);
  }
  for (const key of LINK_KEYS) note(`external_links.${key}`, config.external_links[key], defaults.external_links[key]);
  for (const [ruleId, options] of Object.entries(config.rule_options)) note(`rule_options.${ruleId}`, options, {});
  for (const search of config.custom.search) note(`custom.search "${search.name}"`, search);
  for (const extract of config.custom.extract) note(`custom.extract "${extract.name}"`, extract);
  return settings;
}

/** Undefined when no file was read and every setting is at its default */
export function configUsed(config: SeomatorConfig, configPath: string | null): ConfigUsed | undefined {
  const settings = settingsInForce(config);
  if (configPath === null && Object.keys(settings).length === 0) return undefined;
  return { file: configPath && tildePath(configPath), settings };
}
