/**
 * What the last update check learned, kept under $SEOMATOR_HOME/update-check/.
 *
 * One file per channel base, so a staging or local test run never writes
 * into the production record. Reads never throw: an unreadable cache is
 * simply an empty one, and the next refresh replaces it.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { getGlobalDir } from '../storage/paths.js';
import type { UpdateBase } from './manifest.js';

export interface CachedError {
  code: string;
  detail: string;
  at: string;
}

export interface UpdateCache {
  /** Last time a refresh started, success or not */
  attemptedAt?: string;
  /** Last time a refresh read a valid pointer */
  checkedAt?: string;
  /** Highest serial ever accepted; a lower one is a replay */
  serial?: number;
  latest?: { version: string; released: string; withdrawn: string[] };
  lastError?: CachedError | null;
  /** What the notice last said, and when: at most once a day per version */
  notifiedKey?: string;
  notifiedAt?: string;
}

/** How long a claim on a refresh holds before another run may take over */
export const CLAIM_TTL_MS = 10 * 60 * 1000;

export function updateCheckDir(): string {
  return path.join(getGlobalDir(), 'update-check');
}

/** `<hash of base>-<channel>`; a test-key run gets its own namespace */
export function cacheNamespace(base: UpdateBase, testKey: boolean): string {
  const hash = createHash('sha256').update(base.href + (testKey ? '#test-key' : '')).digest('hex').slice(0, 12);
  return `${hash}-${base.channel}`;
}

export function cachePath(namespace: string): string {
  return path.join(updateCheckDir(), `${namespace}.json`);
}

export function readCache(namespace: string): UpdateCache {
  try {
    const value = JSON.parse(fs.readFileSync(cachePath(namespace), 'utf8'));
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as UpdateCache) : {};
  } catch {
    return {};
  }
}

/** Write via a temp file and a rename, so a reader never sees half a file */
export function writeCache(namespace: string, cache: UpdateCache): void {
  const file = cachePath(namespace);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(cache, null, 2) + '\n');
  fs.renameSync(temp, file);
}

/** Update a few fields, keeping the rest */
export function patchCache(namespace: string, patch: Partial<UpdateCache>): UpdateCache {
  const next = { ...readCache(namespace), ...patch };
  writeCache(namespace, next);
  return next;
}

function claimPath(namespace: string): string {
  return path.join(updateCheckDir(), `${namespace}.claim`);
}

/**
 * Take the right to refresh, or learn that another run has it.
 *
 * Created with O_EXCL, so of several runs started together exactly one
 * succeeds. A claim older than ten minutes belongs to a refresh that died, and
 * is taken over. If the folder cannot be written there is no claim and so no
 * refresh: better no check than a request on every run.
 */
export function takeClaim(namespace: string, now: number = Date.now()): boolean {
  const file = claimPath(namespace);
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
  } catch {
    return false;
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.writeFileSync(file, String(now), { flag: 'wx' });
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') return false;
      let stale = false;
      try {
        stale = now - fs.statSync(file).mtimeMs > CLAIM_TTL_MS;
      } catch {
        stale = true;
      }
      if (!stale) return false;
      try {
        fs.unlinkSync(file);
      } catch {
        return false;
      }
    }
  }
  return false;
}

export function releaseClaim(namespace: string): void {
  try {
    fs.unlinkSync(claimPath(namespace));
  } catch {
    // already gone
  }
}
