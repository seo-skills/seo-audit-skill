/**
 * The once-a-day update check and the one-line notice it feeds.
 *
 * A command never waits on the network for this. When the cache is a day old,
 * the CLI starts a detached child (`self __refresh-update-cache`) that fetches
 * `latest.json` and rewrites the cache; the notice only ever reads the cache.
 * So the first run after a release says nothing and a later run says it once.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { spawn } from 'node:child_process';
import type { KeyObject } from 'node:crypto';
import { getGlobalSettingsPath } from '../storage/paths.js';
import { getVersion } from '../version.js';
import {
  fetchLatest,
  resolveUpdateBase,
  trustedKeys,
  usesTestKey,
  UpdateError,
  type LatestPointer,
  type UpdateBase,
} from './manifest.js';
import {
  cacheNamespace,
  patchCache,
  readCache,
  releaseClaim,
  takeClaim,
  updateCheckDir,
  type CachedError,
  type UpdateCache,
} from './cache.js';
import { PACKAGE_NAME, pathKind } from './install-kind.js';
import { findCopies, readMarker, type Locations } from './skill-paths.js';
import { compareVersions, isValidVersion } from './version.js';

export const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const DOWNLOADS_PAGE = 'https://downloads.seomator.com/index.html';
export const DISCLOSURE =
  'SEOmator now checks downloads.seomator.com once a day for updates. Turn it off: seomator config update.check false --global';

// =============================================================================
// Whether to check at all
// =============================================================================

/** 1/true/yes (anything but empty, 0, false, no) */
export function envFlag(value: string | undefined): boolean {
  if (value === undefined) return false;
  const normal = value.trim().toLowerCase();
  return normal !== '' && normal !== '0' && normal !== 'false' && normal !== 'no';
}

/** `update.check` from the global settings file, if set there */
export function readUpdateSetting(): boolean | undefined {
  try {
    const settings = JSON.parse(fs.readFileSync(getGlobalSettingsPath(), 'utf8'));
    const value = settings?.update?.check;
    return typeof value === 'boolean' ? value : undefined;
  } catch {
    return undefined;
  }
}

export type DisabledReason = 'ci' | 'test' | 'env' | 'setting';

/**
 * Why this run must not check, or null.
 *
 * CI runs never check: a fresh runner would ask on every job. The opt-outs are
 * this tool's own variable, the `NO_UPDATE_NOTIFIER` convention other CLIs
 * honour, `DO_NOT_TRACK`, and `update.check = false` in the global settings.
 * A run replaying recordings (`SEOMATOR_REPLAY`, developer tooling) makes no
 * request at all, so it does not check either.
 */
export function checkDisabled(env: NodeJS.ProcessEnv = process.env): DisabledReason | null {
  if (envFlag(env['CI'])) return 'ci';
  if (env['VITEST']) return 'test';
  if (envFlag(env['SEOMATOR_NO_UPDATE_CHECK']) || envFlag(env['NO_UPDATE_NOTIFIER']) || envFlag(env['DO_NOT_TRACK'])) return 'env';
  if (env['SEOMATOR_REPLAY']?.trim()) return 'env';
  if (readUpdateSetting() === false) return 'setting';
  return null;
}

// =============================================================================
// The channel and its cache
// =============================================================================

export interface Channel {
  base: UpdateBase;
  keys: Map<string, KeyObject>;
  namespace: string;
}

/** The channel this run reads. Throws an UpdateError for a bad base. */
export function openChannel(env: NodeJS.ProcessEnv = process.env): Channel {
  const base = resolveUpdateBase(env);
  return { base, keys: trustedKeys(base, env), namespace: cacheNamespace(base, usesTestKey(base, env)) };
}

export function toCachedError(error: unknown, now: Date): CachedError {
  if (error instanceof UpdateError) return { code: error.code, detail: error.detail, at: now.toISOString() };
  return { code: 'unexpected', detail: error instanceof Error ? error.message : String(error), at: now.toISOString() };
}

export interface RefreshResult {
  pointer?: LatestPointer;
  error?: CachedError;
  cache: UpdateCache;
}

/**
 * Fetch `latest.json` and record what it says.
 *
 * A pointer is believed only if its serial is at least the highest one seen:
 * an older signed pointer served again (to hide a release, say) is recorded
 * as a `stale` error and ignored. A rollback is a newer serial pointing at an
 * older version, so it is accepted.
 */
export async function refresh(channel: Channel, now: Date = new Date()): Promise<RefreshResult> {
  patchCache(channel.namespace, { attemptedAt: now.toISOString() });
  let pointer: LatestPointer;
  try {
    pointer = await fetchLatest(channel.base, channel.keys, now);
  } catch (error) {
    const lastError = toCachedError(error, now);
    return { error: lastError, cache: patchCache(channel.namespace, { lastError }) };
  }

  const known = readCache(channel.namespace).serial;
  if (known !== undefined && pointer.serial < known) {
    const lastError = { code: 'stale', detail: `latest.json has serial ${pointer.serial}, older than ${known} already seen`, at: now.toISOString() };
    return { error: lastError, cache: patchCache(channel.namespace, { lastError }) };
  }
  const cache = patchCache(channel.namespace, {
    checkedAt: now.toISOString(),
    serial: pointer.serial,
    latest: { version: pointer.version, released: pointer.released, withdrawn: pointer.withdrawn },
    lastError: null,
  });
  return { pointer, cache };
}

/** The hidden `self __refresh-update-cache` command, run detached */
export async function runRefreshCommand(): Promise<void> {
  let channel: Channel;
  try {
    channel = openChannel();
  } catch {
    return;
  }
  try {
    await refresh(channel);
  } finally {
    releaseClaim(channel.namespace);
  }
}

/**
 * Start a background refresh if the cache is a day old.
 *
 * Returns whether one was started. Never throws and never waits.
 */
export function startBackgroundRefresh(
  env: NodeJS.ProcessEnv = process.env,
  now: number = Date.now(),
  spawnFn: typeof spawn = spawn,
  entry: string | undefined = process.argv[1]
): boolean {
  try {
    if (checkDisabled(env) || !entry) return false;
    const channel = openChannel(env);
    const attempted = Date.parse(readCache(channel.namespace).attemptedAt ?? '');
    if (Number.isFinite(attempted) && now - attempted < CHECK_INTERVAL_MS) return false;
    if (!takeClaim(channel.namespace, now)) return false;

    const child = spawnFn(process.execPath, [entry, 'self', '__refresh-update-cache'], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      // The child must not start a refresh of its own
      env: { ...env, SEOMATOR_NO_UPDATE_CHECK: '1' },
    });
    child.on('error', () => releaseClaim(channel.namespace));
    child.unref();
    return true;
  } catch {
    return false;
  }
}

// =============================================================================
// The notice
// =============================================================================

export interface NoticeContext {
  current: string;
  kind: 'npx' | 'source' | 'installed';
  /** The command the user ran, for the npx suggestion */
  command: string;
  now: Date;
  where?: Locations;
}

/** What to run to get the newest version, by how this copy was installed */
export function updateAction(kind: NoticeContext['kind'], command: string): string {
  if (kind === 'npx') return `Run: npx -y ${PACKAGE_NAME}@latest${command ? ` ${command}` : ''}`;
  if (kind === 'source') return `Download: ${DOWNLOADS_PAGE}`;
  return 'Run: seomator self update';
}

/**
 * The one line worth saying, with the key that throttles it.
 *
 * A withdrawn version comes first, then a newer release, then a skill that no
 * longer matches the CLI (which catches a plain `npm i -g` that left the skill
 * behind). Copies without a marker were installed by another tool and are
 * left out: their version is unknown.
 */
export function noticeFor(cache: UpdateCache, context: NoticeContext): { key: string; line: string } | null {
  const { current, kind, command } = context;
  const latest = cache.latest?.version;
  if (latest && isValidVersion(latest) && isValidVersion(current)) {
    if (cache.latest?.withdrawn.includes(current)) {
      const fix = kind === 'npx'
        ? `Run: npx -y ${PACKAGE_NAME}@${latest}${command ? ` ${command}` : ''}`
        : `Run: npm i -g ${PACKAGE_NAME}@${latest} then seomator skill update`;
      return { key: `withdrawn:${current}`, line: `SEOmator ${current} was withdrawn. ${fix}` };
    }
    if (compareVersions(latest, current) > 0) {
      return { key: `update:${latest}`, line: `SEOmator ${latest} is out (you have ${current}). ${updateAction(kind, command)}` };
    }
  }

  for (const copy of findCopies(context.where).copies) {
    const marker = readMarker(copy.real);
    if (marker && marker.version !== current) {
      const run = kind === 'npx' ? `npx -y ${PACKAGE_NAME}@latest skill update` : 'seomator skill update';
      return {
        key: `skill:${marker.version}->${current}`,
        line: `Your seo-audit skill is ${marker.version}; SEOmator is ${current}. Run: ${run}`,
      };
    }
  }
  return null;
}

/** Whether `key` was already said within the last day */
function recentlySaid(cache: UpdateCache, key: string, now: Date): boolean {
  if (cache.notifiedKey !== key) return false;
  const at = Date.parse(cache.notifiedAt ?? '');
  return Number.isFinite(at) && now.getTime() - at < CHECK_INTERVAL_MS;
}

/** Say once, ever, that the CLI now makes this request */
function takeDisclosure(): boolean {
  try {
    fs.mkdirSync(updateCheckDir(), { recursive: true });
    fs.writeFileSync(path.join(updateCheckDir(), 'disclosed'), new Date().toISOString(), { flag: 'wx' });
    return true;
  } catch {
    return false;
  }
}

/**
 * Write the notice to stderr if there is one to write.
 *
 * Synchronous on purpose: it runs from the `exit` handler, where an async
 * write could be lost. Never throws.
 */
export function emitNotice(
  command: string,
  env: NodeJS.ProcessEnv = process.env,
  now: Date = new Date(),
  write: (line: string) => void = (line) => fs.writeSync(2, line + '\n'),
  where?: Locations
): void {
  try {
    if (checkDisabled(env)) return;
    const channel = openChannel(env);
    const cache = readCache(channel.namespace);
    const notice = noticeFor(cache, { current: getVersion(), kind: pathKind(), command, now, ...(where && { where }) });

    if (notice && !notice.key.startsWith('skill:')) {
      if (recentlySaid(cache, notice.key, now)) return;
      write(notice.line);
      patchCache(channel.namespace, { notifiedKey: notice.key, notifiedAt: now.toISOString() });
      return;
    }
    if (takeDisclosure()) {
      write(DISCLOSURE);
      return;
    }
    if (notice && !recentlySaid(cache, notice.key, now)) {
      write(notice.line);
      patchCache(channel.namespace, { notifiedKey: notice.key, notifiedAt: now.toISOString() });
    }
  } catch {
    // A notice is never worth failing a command over
  }
}

/** Commands that never print the notice */
function quietCommand(argv: string[]): boolean {
  const [command, sub] = [argv[2], argv[3]];
  if (command === 'mcp' || command === 'skill' || command === 'serve') return true;
  return command === 'self' && (sub === 'update' || sub === '__refresh-update-cache');
}

/**
 * Wire the check into a CLI run: maybe start a refresh, and say the notice at
 * exit. Called once from `cli.ts`, before the command runs.
 *
 * `serve` prints its notice itself, after its address, because it runs for
 * hours; `mcp` refreshes but never prints, since stderr is its log.
 */
export function installUpdateCheck(
  argv: string[] = process.argv,
  env: NodeJS.ProcessEnv = process.env,
  start: (env: NodeJS.ProcessEnv) => unknown = startBackgroundRefresh
): void {
  const command = argv[2];
  // Help and --version stay instant; the hidden refresh must not recurse
  if (!command || command.startsWith('-') || command === 'help') return;
  if (command === 'self' && argv[3] === '__refresh-update-cache') return;
  // Turning the check off must not be what sends the request
  if (command === 'config' && argv[3] === 'update.check') return;

  start(env);
  if (quietCommand(argv) || !process.stderr.isTTY) return;

  process.on('exit', (code) => {
    if (code === 0) emitNotice(command, env);
  });
}

// =============================================================================
// Status, for doctor and `self update --check`
// =============================================================================

export type UpdateState = 'current' | 'available' | 'ahead' | 'withdrawn' | 'unchecked' | 'disabled' | 'error';

export interface UpdateStatus {
  status: UpdateState;
  current: string;
  latest?: string;
  checkedAt?: string;
  lastError?: CachedError | null;
}

/** Where `current` stands against what the cache last learned */
export function statusFrom(cache: UpdateCache, current: string, disabled: boolean): UpdateStatus {
  const base = { current, ...(cache.checkedAt && { checkedAt: cache.checkedAt }), ...(cache.lastError && { lastError: cache.lastError }) };
  if (disabled) return { status: 'disabled', ...base };
  const latest = cache.latest?.version;
  if (!latest || !isValidVersion(latest) || !isValidVersion(current)) {
    return { status: cache.lastError ? 'error' : 'unchecked', ...base };
  }
  if (cache.latest?.withdrawn.includes(current)) return { status: 'withdrawn', latest, ...base };
  const order = compareVersions(latest, current);
  return { status: order > 0 ? 'available' : order < 0 ? 'ahead' : 'current', latest, ...base };
}
