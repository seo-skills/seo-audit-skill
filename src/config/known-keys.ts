/**
 * Which keys a config file may set.
 *
 * The defaults are the list: every key the schema has is in them, so a key
 * added there is known here without a second list to keep. Three places take
 * names of the user's own, and are checked where those names mean something:
 * `[rules.override]` and `[rule_options]` hold rule ids (`validator.ts`), and
 * `[[custom.search]]` / `[[custom.extract]]` are lists of tables
 * (`custom/custom-checks.ts`).
 */
import type { PartialSeomatorConfig, SeomatorConfig } from './schema.js';
import { CI_KEYS, RULE_OVERRIDE_KEYS } from './schema.js';
import { getDefaultConfig } from './defaults.js';
import { suggestClosest } from './suggest.js';

type Table = Record<string, unknown>;

const isTable = (value: unknown): value is Table => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Tables whose keys are rule ids rather than keys of the schema */
const RULE_ID_TABLES: readonly string[] = ['rules.override', 'rule_options'];

/** Read from the global settings file by the daily update check, not part of a run's config */
export const UPDATE_KEY = 'update.check';

/** Every setting's dotted path, `crawler.max_pages`; a rule-id table counts as one */
export function knownConfigKeys(): string[] {
  const keys: string[] = [];
  const walk = (table: Table, prefix: string) => {
    for (const [key, value] of Object.entries(table)) {
      const path = prefix + key;
      if (isTable(value) && !RULE_ID_TABLES.includes(path)) walk(value, `${path}.`);
      else keys.push(path);
    }
  };
  walk(getDefaultConfig() as unknown as Table, '');
  return keys;
}

/** The known key closest to `path`, for a "Did you mean"; undefined when none is close */
export function closestConfigKey(path: string): string | undefined {
  const known = knownConfigKeys();
  // The section is usually right and the key misspelled, or the section left out
  const section = path.slice(0, path.lastIndexOf('.') + 1);
  const siblings = section ? known.filter((key) => key.startsWith(section)) : [];
  const leaf = path.slice(section.length);
  const sibling = suggestClosest(leaf, siblings.map((key) => key.slice(section.length)), 1)[0];
  if (sibling !== undefined) return section + sibling;
  const sameName = known.find((key) => key.endsWith(`.${leaf}`));
  return sameName ?? suggestClosest(path, known, 1)[0];
}

/** ` Did you mean "crawler.max_pages"?`, or an empty string when nothing is close */
export function didYouMeanKey(path: string): string {
  const close = closestConfigKey(path);
  return close === undefined ? '' : ` Did you mean "${close}"?`;
}

/** A key a config file sets that nothing reads as written */
export interface UnknownKey {
  /** Dotted path: `crawler.max_pagez` */
  path: string;
  /** Why it does nothing, with the likely key */
  message: string;
}

/**
 * The keys in one config file that no command reads. They never stop a run:
 * the file worked before the key was looked at, and it still does.
 *
 * An unknown key under `[ci]` is left out: the validator refuses it, since it
 * would be a gate that never fires.
 */
export function findUnknownKeys(config: PartialSeomatorConfig): UnknownKey[] {
  const found: UnknownKey[] = [];
  const walk = (table: Table, shape: Table, prefix: string) => {
    for (const [key, value] of Object.entries(table)) {
      const path = prefix + key;
      if (path === 'update' && isTable(value)) continue;
      if (!Object.hasOwn(shape, key)) {
        if (prefix !== 'ci.') found.push({ path, message: `unknown key, so it has no effect.${didYouMeanKey(path)}` });
        continue;
      }
      const known = shape[key];
      if (!isTable(known) || RULE_ID_TABLES.includes(path)) continue;
      if (isTable(value)) walk(value, known, `${path}.`);
      else found.push({ path, message: `must be a table ([${path}]), so this value has no effect.` });
    }
  };
  if (isTable(config)) walk(config, getDefaultConfig() as unknown as Table, '');
  return found;
}

/** What the rule registry knows, for keys that hold a rule id */
export interface RuleKeys {
  ruleIds: readonly string[];
  /** The names of the options a rule reads */
  optionsOf: (ruleId: string) => readonly string[];
}

/**
 * Why `seomator config <path> <value>` may not write `path`, or null when it
 * may. The key alone is judged; whether the value is valid is
 * `config validate`'s to say.
 */
export function refuseKey(path: string, value: unknown, rules: RuleKeys): string | null {
  const parts = path.split('.');
  const table = RULE_ID_TABLES.find((prefix) => path.startsWith(`${prefix}.`));
  if (table) {
    const [ruleId, key, ...rest] = parts.slice(table.split('.').length);
    if (!rules.ruleIds.includes(ruleId!)) {
      const close = suggestClosest(ruleId!, rules.ruleIds, 1)[0];
      return `Unknown rule id "${ruleId}" in ${path}.${close ? ` Did you mean "${table}.${[close, key, ...rest].filter(Boolean).join('.')}"?` : ''}`;
    }
    if (key === undefined) return isTable(value) ? null : tableMessage(path);
    const allowed = table === 'rule_options' ? rules.optionsOf(ruleId!) : RULE_OVERRIDE_KEYS;
    if (rest.length === 0 && allowed.includes(key)) return null;
    const close = suggestClosest(key, allowed, 1)[0];
    if (allowed.length === 0) return `Unknown key: ${path}. ${ruleId} reads no options.`;
    return `Unknown key: ${path}.${close ? ` Did you mean "${table}.${ruleId}.${close}"?` : ''} Valid keys there: ${allowed.join(', ')}.`;
  }

  let shape: unknown = getDefaultConfig() satisfies SeomatorConfig;
  for (const part of parts) {
    if (!isTable(shape) || !Object.hasOwn(shape, part)) return `Unknown key: ${path}.${didYouMeanKey(path)}`;
    shape = shape[part];
  }
  if (!isTable(shape)) return null;
  if (!isTable(value)) return tableMessage(path);
  // A whole table at once: each key in it is written too
  const nested = parts.reduceRight<unknown>((inner, part) => ({ [part]: inner }), value) as PartialSeomatorConfig;
  const unknown = [
    ...findUnknownKeys(nested).map((one) => one.path),
    ...(path === 'ci' ? Object.keys(value).filter((key) => !(CI_KEYS as readonly string[]).includes(key)).map((key) => `ci.${key}`) : []),
  ][0];
  return unknown === undefined ? null : `Unknown key: ${unknown}.${didYouMeanKey(unknown)}`;
}

const tableMessage = (path: string) => `${path} is a table, not a setting. Set one of its keys: seomator config ${path}.<key> <value>.`;
