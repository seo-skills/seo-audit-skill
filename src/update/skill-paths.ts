/**
 * Where copies of the seo-audit skill live, and what each one says it is.
 *
 * Claude Code reads `~/.claude/skills/<name>` and `./.claude/skills/<name>`;
 * `npx skills add` writes `~/.agents/skills/<name>` (and links the Claude
 * folder to it). Copies installed with `--dir` somewhere else are recorded in
 * $SEOMATOR_HOME/skills.json so `skill update` can find them again.
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { getGlobalDir } from '../storage/paths.js';
import { SKILL_MARKER } from './manifest.js';
import { isValidVersion } from './version.js';

export const SKILL_NAME = 'seo-audit';

export interface Locations {
  home: string;
  cwd: string;
}

export function defaultLocations(): Locations {
  return { home: os.homedir(), cwd: process.cwd() };
}

/** Where `skill install` writes without `--dir` */
export function installDir(scope: 'user' | 'project', where: Locations = defaultLocations()): string {
  const base = scope === 'user' ? where.home : where.cwd;
  return path.join(base, '.claude', 'skills', SKILL_NAME);
}

/** The four places agents load the skill from, user-wide first */
export function searchDirs(where: Locations = defaultLocations()): string[] {
  return [
    path.join(where.home, '.claude', 'skills', SKILL_NAME),
    path.join(where.cwd, '.claude', 'skills', SKILL_NAME),
    path.join(where.home, '.agents', 'skills', SKILL_NAME),
    path.join(where.cwd, '.agents', 'skills', SKILL_NAME),
  ];
}

function registryPath(): string {
  return path.join(getGlobalDir(), 'skills.json');
}

/** Folders installed with `--dir`, as recorded at install time */
export function recordedDirs(): string[] {
  try {
    const value = JSON.parse(fs.readFileSync(registryPath(), 'utf8'));
    return Array.isArray(value?.targets) ? value.targets.filter((t: unknown): t is string => typeof t === 'string') : [];
  } catch {
    return [];
  }
}

function writeRecorded(targets: string[]): void {
  fs.mkdirSync(path.dirname(registryPath()), { recursive: true });
  fs.writeFileSync(registryPath(), JSON.stringify({ targets: [...new Set(targets)].sort() }, null, 2) + '\n');
}

export function recordDir(dir: string): void {
  writeRecorded([...recordedDirs(), path.resolve(dir)]);
}

export function forgetDir(dir: string): void {
  const resolved = path.resolve(dir);
  writeRecorded(recordedDirs().filter((target) => target !== resolved));
}

export interface SkillMarkerData {
  version: string;
  files: Record<string, string>;
}

/** The marker the CLI wrote into a folder, or null for a copy it did not make */
export function readMarker(dir: string): SkillMarkerData | null {
  try {
    const value = JSON.parse(fs.readFileSync(path.join(dir, SKILL_MARKER), 'utf8'));
    if (!isValidVersion(value?.version) || typeof value.files !== 'object' || value.files === null) return null;
    const files: Record<string, string> = {};
    for (const [file, hash] of Object.entries(value.files)) {
      if (typeof hash === 'string') files[file] = hash;
    }
    return { version: value.version, files };
  } catch {
    return null;
  }
}

export interface FoundCopy {
  /** The path as searched or recorded */
  path: string;
  /** Its real path: two paths that resolve here are one copy */
  real: string;
  /** Recorded with `--dir`, rather than found in a default place */
  recorded: boolean;
}

/**
 * Every existing skill copy, each real folder once.
 *
 * A recorded folder that no longer exists is returned in `vanished` so the
 * caller can say so and drop it.
 */
export function findCopies(where: Locations = defaultLocations(), extra: string[] = []): { copies: FoundCopy[]; vanished: string[] } {
  const copies: FoundCopy[] = [];
  const vanished: string[] = [];
  const seen = new Set<string>();
  const recorded = new Set(recordedDirs());
  const candidates = [...extra.map((p) => path.resolve(p)), ...searchDirs(where), ...recorded];

  for (const candidate of candidates) {
    let real: string;
    try {
      real = fs.realpathSync(candidate);
      if (!fs.statSync(real).isDirectory()) continue;
    } catch {
      if (recorded.has(candidate)) vanished.push(candidate);
      continue;
    }
    if (seen.has(real)) continue;
    seen.add(real);
    copies.push({ path: candidate, real, recorded: recorded.has(candidate) });
  }
  return { copies, vanished: [...new Set(vanished)] };
}
