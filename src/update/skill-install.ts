/**
 * Writing the seo-audit skill into a folder an agent loads from.
 *
 * Two promises. Nothing the user changed is lost: a copy is replaced only when
 * its files are exactly what the CLI installed (or exactly a published
 * release), and anything else needs `--replace`, which moves it to a backup
 * first. And a crash never leaves the agent without a skill: the new files are
 * written beside the old ones and swapped in with renames, with a journal that
 * the next skill command reads to finish or undo a swap that was cut short.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { getGlobalDir } from '../storage/paths.js';
import { SKILL_FILE_MAX_BYTES, SKILL_MARKER, SKILL_TOTAL_MAX_BYTES, sha256Hex, type ReleaseManifest } from './manifest.js';
import { readMarker, type SkillMarkerData } from './skill-paths.js';

/** Files an OS drops into folders on its own; never a user's edit */
const OS_LITTER = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini']);
const MAX_SCANNED_FILES = 500;

export type CopyState =
  /** Marker present and every file matches it */
  | { kind: 'ours'; marker: SkillMarkerData }
  /** No marker, but the files are exactly this release's */
  | { kind: 'matches-release' }
  /** Marker present, files changed, added or removed since */
  | { kind: 'modified'; files: string[] }
  /**
   * A git checkout, such as a clone made by `npx skills add`. git is never run
   * in it: a folder found under the current directory may come from a cloned
   * repository, and its `.git/config` can name commands (`core.fsmonitor`,
   * filter drivers) that `git status` would execute.
   */
  | { kind: 'git' }
  /** No marker and not a published release: installed by something else */
  | { kind: 'foreign' }
  /** An empty folder */
  | { kind: 'empty' };

/**
 * Every file under `dir` with its sha256, or null when the folder cannot be a
 * skill the CLI wrote: too many files, a file over the size caps, or anything
 * that is not a plain file or folder. Symlinks are never followed, so a link
 * to `/dev/zero` or to the rest of the disk is not read.
 */
export function hashFolder(dir: string): Map<string, string> | null {
  const hashes = new Map<string, string>();
  let total = 0;
  const walk = (folder: string, prefix: string): boolean => {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      if (OS_LITTER.has(entry.name)) continue;
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) {
        if (!walk(full, relative)) return false;
        continue;
      }
      if (!entry.isFile()) return false;
      if (relative === SKILL_MARKER) continue;
      const { size } = fs.lstatSync(full);
      total += size;
      if (size > SKILL_FILE_MAX_BYTES || total > SKILL_TOTAL_MAX_BYTES) return false;
      hashes.set(relative, sha256Hex(fs.readFileSync(full)));
      if (hashes.size > MAX_SCANNED_FILES) return false;
    }
    return true;
  };
  return walk(dir, '') ? hashes : null;
}

/** Whether `actual` holds exactly the files in `expected`, byte for byte */
function sameFiles(actual: Map<string, string>, expected: Record<string, string>): string[] {
  const differences: string[] = [];
  for (const [file, hash] of Object.entries(expected)) {
    if (actual.get(file) !== hash) differences.push(actual.has(file) ? `${file} (changed)` : `${file} (missing)`);
  }
  for (const file of actual.keys()) {
    if (!(file in expected)) differences.push(`${file} (added)`);
  }
  return differences;
}

export function releaseHashes(release: ReleaseManifest): Record<string, string> {
  return Object.fromEntries(release.skill.files.map((file) => [file.path, file.sha256]));
}

/** What is in an existing skill folder, and so what may be done to it */
export function classifyCopy(dir: string, release: ReleaseManifest | null): CopyState {
  if (!fs.existsSync(dir)) return { kind: 'empty' };
  if (fs.existsSync(path.join(dir, '.git'))) return { kind: 'git' };
  const files = hashFolder(dir);
  if (files === null) return { kind: 'foreign' };
  const marker = readMarker(dir);
  if (marker) {
    const differences = sameFiles(files, marker.files);
    return differences.length === 0 ? { kind: 'ours', marker } : { kind: 'modified', files: differences };
  }
  if (files.size === 0) return { kind: 'empty' };
  if (release && sameFiles(files, releaseHashes(release)).length === 0) return { kind: 'matches-release' };
  return { kind: 'foreign' };
}

// =============================================================================
// Locking and the swap journal
// =============================================================================

interface Journal {
  target: string;
  tmp: string;
  old: string | null;
}

const LOCK_TTL_MS = 10 * 60 * 1000;

function lockFiles(target: string): { lock: string; journal: string } {
  const id = createHash('sha256').update(target).digest('hex').slice(0, 16);
  const dir = path.join(getGlobalDir(), 'locks');
  return { lock: path.join(dir, `skill-${id}.lock`), journal: path.join(dir, `skill-${id}.json`) };
}

export class SkillSwapError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SkillSwapError';
  }
}

/**
 * Finish or undo a swap that a crash interrupted, reading only the journal and
 * what is on disk.
 *
 * The commit point is the rename of the new folder into place. Before it, the
 * old folder is put back; after it, the old folder is deleted.
 */
export function recoverSwap(target: string): void {
  const { journal } = lockFiles(target);
  let entry: Journal;
  try {
    entry = JSON.parse(fs.readFileSync(journal, 'utf8')) as Journal;
  } catch {
    return;
  }
  const exists = (p: string | null): p is string => p !== null && fs.existsSync(p);
  if (exists(entry.old)) {
    if (fs.existsSync(entry.target)) fs.rmSync(entry.old, { recursive: true, force: true });
    else fs.renameSync(entry.old, entry.target);
  }
  if (exists(entry.tmp)) fs.rmSync(entry.tmp, { recursive: true, force: true });
  fs.rmSync(journal, { force: true });
}

function takeLock(target: string): () => void {
  const { lock } = lockFiles(target);
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.writeFileSync(lock, String(process.pid), { flag: 'wx' });
      return () => fs.rmSync(lock, { force: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const age = Date.now() - fs.statSync(lock).mtimeMs;
      if (age < LOCK_TTL_MS) throw new SkillSwapError(`Another skill command is changing ${target}. Try again when it finishes.`);
      fs.rmSync(lock, { force: true });
    }
  }
  throw new SkillSwapError(`Could not lock ${target}`);
}

/** Test hook: throw after a named step, to prove recovery from each one */
export const swapCrashPoint: { after?: 'staged' | 'old-moved' | 'committed' } = {};

export interface SwapResult {
  /** Where the replaced copy went, when it was kept */
  backup?: string;
}

/**
 * Put `files` (and a marker) at `target`, replacing what is there.
 *
 * `target` is a real path: the caller resolves symlinks, so a link such as
 * `~/.claude/skills/seo-audit` keeps pointing at the folder it pointed at.
 */
export function swapInSkill(
  target: string,
  files: Map<string, Uint8Array>,
  marker: SkillMarkerData,
  options: { backupDir?: string } = {}
): SwapResult {
  const parent = path.dirname(target);
  fs.mkdirSync(parent, { recursive: true });
  const release = takeLock(target);
  const { journal } = lockFiles(target);
  const suffix = randomBytes(4).toString('hex');
  const entry: Journal = { target, tmp: path.join(parent, `.seo-audit.tmp-${suffix}`), old: null };

  try {
    recoverSwap(target);
    fs.writeFileSync(journal, JSON.stringify(entry));
    for (const [file, body] of files) {
      const full = path.join(entry.tmp, ...file.split('/'));
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, body);
    }
    fs.writeFileSync(path.join(entry.tmp, SKILL_MARKER), JSON.stringify(marker, null, 2) + '\n');
    if (swapCrashPoint.after === 'staged') throw new Error('crash after staged');

    if (fs.existsSync(target)) {
      entry.old = path.join(parent, `.seo-audit.old-${suffix}`);
      fs.writeFileSync(journal, JSON.stringify(entry));
      fs.renameSync(target, entry.old);
      if (swapCrashPoint.after === 'old-moved') throw new Error('crash after old-moved');
    }
    fs.renameSync(entry.tmp, target);
    if (swapCrashPoint.after === 'committed') throw new Error('crash after committed');

    let backup: string | undefined;
    if (entry.old) {
      if (options.backupDir) {
        backup = moveToBackup(entry.old, options.backupDir);
      } else {
        fs.rmSync(entry.old, { recursive: true, force: true });
      }
    }
    fs.rmSync(journal, { force: true });
    return backup ? { backup } : {};
  } catch (error) {
    if (!(error instanceof Error && error.message.startsWith('crash after'))) {
      // A real failure: undo now rather than leaving it to the next run
      try {
        recoverSwap(target);
      } catch {
        // the journal stays for the next run
      }
    }
    throw error instanceof SkillSwapError ? error : new SkillSwapError(error instanceof Error ? error.message : String(error));
  } finally {
    release();
  }
}

/** Move a folder into the backup area, copying when it is on another disk */
function moveToBackup(from: string, backupRoot: string): string {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  const dest = path.join(backupRoot, `${stamp}-${randomBytes(2).toString('hex')}`, 'seo-audit');
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  try {
    fs.renameSync(from, dest);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error;
    fs.cpSync(from, dest, { recursive: true, verbatimSymlinks: true });
    fs.rmSync(from, { recursive: true, force: true });
  }
  return dest;
}

export function skillBackupDir(): string {
  return path.join(getGlobalDir(), 'skill-backups');
}
