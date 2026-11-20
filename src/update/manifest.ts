/**
 * The release channel on downloads.seomator.com: where it is, how its signed
 * manifests are read, and how the skill files they list are fetched.
 *
 * Two manifests exist. `latest.json` points at the newest release and is
 * written only by `release-assets promote`; `releases/<v>/release.json`
 * describes one release and never changes once published. Both are signed
 * envelopes, `{ payload, sig, keyId }`, where `payload` is the base64 JSON
 * document and `sig` an Ed25519 signature over those exact bytes.
 *
 * Nothing here trusts a URL from the network: every address is derived from
 * the base, a validated version and a validated relative path.
 */
import { createHash, createPublicKey, verify, type KeyObject } from 'node:crypto';
import { EnvHttpProxyAgent, type Dispatcher } from 'undici';
import { netFetch, readBodyCapped, BodyTooLargeError } from '../net/fetch.js';
import { getVersion } from '../version.js';
import { PINNED_KEYS } from './keys.js';
import { pathKind } from './install-kind.js';
import { isValidVersion } from './version.js';

export const DEFAULT_UPDATE_BASE = 'https://downloads.seomator.com';

/** No manifest is anywhere near this; a larger answer is not ours */
export const MANIFEST_MAX_BYTES = 64 * 1024;
export const SKILL_FILE_MAX_BYTES = 1024 * 1024;
export const SKILL_TOTAL_MAX_BYTES = 5 * 1024 * 1024;
export const REQUEST_TIMEOUT_MS = 3000;

export type UpdateErrorCode =
  | 'base'
  | 'offline'
  | 'timeout'
  | 'http'
  | 'not-found'
  | 'too-large'
  | 'signature'
  | 'manifest'
  | 'channel'
  | 'expired'
  | 'stale'
  | 'integrity';

/** Why the channel could not be read. `code` is stable; `detail` is for people. */
export class UpdateError extends Error {
  constructor(
    readonly code: UpdateErrorCode,
    readonly detail: string
  ) {
    super(detail);
    this.name = 'UpdateError';
  }
}

// =============================================================================
// Where the channel is
// =============================================================================

export interface UpdateBase {
  /** Origin and path, no trailing slash */
  href: string;
  /** A loopback base: the only kind that may use a test key */
  loopback: boolean;
  /** The channel this base must serve */
  channel: 'production' | 'staging';
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * The channel to read: `SEOMATOR_UPDATE_BASE`, or downloads.seomator.com.
 *
 * Must be https, except a loopback address used for local testing. A base
 * whose path ends in `/staging` reads the staging channel and nothing else.
 */
export function resolveUpdateBase(env: NodeJS.ProcessEnv = process.env): UpdateBase {
  const raw = env['SEOMATOR_UPDATE_BASE']?.trim() || DEFAULT_UPDATE_BASE;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UpdateError('base', `SEOMATOR_UPDATE_BASE is not a URL: ${raw}`);
  }
  const loopback = LOOPBACK_HOSTS.has(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    throw new UpdateError('base', `The update base must use https: ${raw}`);
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new UpdateError('base', `The update base must be a plain origin and path: ${raw}`);
  }
  const path = url.pathname.replace(/\/+$/, '');
  return {
    href: url.origin + path,
    loopback,
    channel: path.endsWith('/staging') ? 'staging' : 'production',
  };
}

export function latestUrl(base: UpdateBase): string {
  return `${base.href}/latest.json`;
}

export function releaseUrl(base: UpdateBase, version: string): string {
  if (!isValidVersion(version)) throw new UpdateError('manifest', `Not a version: ${version}`);
  return `${base.href}/releases/${version}/release.json`;
}

export function skillFileUrl(base: UpdateBase, version: string, filePath: string): string {
  if (!isValidVersion(version)) throw new UpdateError('manifest', `Not a version: ${version}`);
  if (skillPathProblem(filePath)) throw new UpdateError('manifest', `Rejected skill path: ${filePath}`);
  return `${base.href}/releases/${version}/skill/${filePath}`;
}

// =============================================================================
// Keys and envelopes
// =============================================================================

/** The id an envelope uses to name its key: sha256 of the SPKI DER, 16 hex chars */
export function keyIdOf(spkiDer: Uint8Array): string {
  return createHash('sha256').update(spkiDer).digest('hex').slice(0, 16);
}

/**
 * The keys this run accepts.
 *
 * The pinned production keys always; a test key from
 * `SEOMATOR_UPDATE_TEST_PUBKEY` only when the base is a loopback address, so
 * the variable cannot redirect trust for the real channel.
 */
export function trustedKeys(base: UpdateBase, env: NodeJS.ProcessEnv = process.env): Map<string, KeyObject> {
  const keys = new Map<string, KeyObject>();
  for (const pinned of PINNED_KEYS) {
    keys.set(pinned.id, createPublicKey({ key: Buffer.from(pinned.spki, 'base64'), format: 'der', type: 'spki' }));
  }
  const testKey = env['SEOMATOR_UPDATE_TEST_PUBKEY']?.trim();
  if (testKey && base.loopback) {
    const der = Buffer.from(testKey, 'base64');
    keys.set(keyIdOf(der), createPublicKey({ key: der, format: 'der', type: 'spki' }));
  }
  return keys;
}

/** Whether this run trusts a key outside the pinned set */
export function usesTestKey(base: UpdateBase, env: NodeJS.ProcessEnv = process.env): boolean {
  return base.loopback && Boolean(env['SEOMATOR_UPDATE_TEST_PUBKEY']?.trim());
}

/**
 * Verify a signed envelope and return its document.
 *
 * Nothing in the payload is parsed until the signature has checked out.
 */
export function openEnvelope(raw: Uint8Array, keys: Map<string, KeyObject>): unknown {
  let envelope: unknown;
  try {
    envelope = JSON.parse(Buffer.from(raw).toString('utf8'));
  } catch {
    throw new UpdateError('signature', 'The file is not a signed envelope');
  }
  if (!isRecord(envelope) || typeof envelope.payload !== 'string' || typeof envelope.sig !== 'string' || typeof envelope.keyId !== 'string') {
    throw new UpdateError('signature', 'The file is not a signed envelope');
  }
  const key = keys.get(envelope.keyId);
  if (!key) {
    const pinned = [...keys.keys()].join(', ') || 'none';
    throw new UpdateError('signature', `Signed by key ${envelope.keyId}, which this version does not trust (pinned: ${pinned})`);
  }
  const payload = Buffer.from(envelope.payload, 'base64');
  const sig = Buffer.from(envelope.sig, 'base64');
  if (sig.length !== 64 || !verify(null, payload, key, sig)) {
    throw new UpdateError('signature', `The signature does not match (key ${envelope.keyId})`);
  }
  try {
    return JSON.parse(payload.toString('utf8'));
  } catch {
    throw new UpdateError('manifest', 'The signed document is not JSON');
  }
}

// =============================================================================
// Documents
// =============================================================================

/** `latest.json`: which release is current on this channel */
export interface LatestPointer {
  schema: 1;
  channel: 'production' | 'staging';
  /** Rises by one with every promote; a lower one is a replay */
  serial: number;
  version: string;
  released: string;
  /** After this date the pointer is no longer trusted to be current */
  expires: string;
  /** Versions taken down; a user on one is told to move off it */
  withdrawn: string[];
}

export interface SkillFile {
  path: string;
  sha256: string;
  bytes: number;
}

/** `releases/<v>/release.json`: everything about one release */
export interface ReleaseManifest {
  schema: 1;
  version: string;
  skill: { name: string; files: SkillFile[] };
  source?: { sha256: string };
  tarball?: { sha256: string };
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const SHA256 = /^[0-9a-f]{64}$/;

/** Validate the fields this version reads; unknown fields are ignored. */
export function parseLatest(value: unknown): LatestPointer {
  if (!isRecord(value)) throw new UpdateError('manifest', 'latest.json is not an object');
  if (value.schema !== 1) throw new UpdateError('manifest', `latest.json has schema ${String(value.schema)}, which this version cannot read`);
  const { channel, serial, version, released, expires, withdrawn } = value;
  if (channel !== 'production' && channel !== 'staging') throw new UpdateError('manifest', 'latest.json has no valid channel');
  if (typeof serial !== 'number' || !Number.isSafeInteger(serial) || serial < 1) throw new UpdateError('manifest', 'latest.json has no valid serial');
  if (!isValidVersion(version)) throw new UpdateError('manifest', 'latest.json has no valid version');
  if (typeof released !== 'string' || !DATE.test(released)) throw new UpdateError('manifest', 'latest.json has no valid release date');
  if (typeof expires !== 'string' || !DATE.test(expires)) throw new UpdateError('manifest', 'latest.json has no valid expiry date');
  if (!Array.isArray(withdrawn) || !withdrawn.every(isValidVersion)) throw new UpdateError('manifest', 'latest.json has an invalid withdrawn list');
  return { schema: 1, channel, serial, version, released, expires, withdrawn: [...withdrawn] };
}

/** Validate the fields this version reads; unknown fields are ignored. */
export function parseRelease(value: unknown): ReleaseManifest {
  if (!isRecord(value)) throw new UpdateError('manifest', 'release.json is not an object');
  if (value.schema !== 1) throw new UpdateError('manifest', `release.json has schema ${String(value.schema)}, which this version cannot read`);
  if (!isValidVersion(value.version)) throw new UpdateError('manifest', 'release.json has no valid version');
  const skill = value.skill;
  if (!isRecord(skill) || typeof skill.name !== 'string' || !Array.isArray(skill.files)) {
    throw new UpdateError('manifest', 'release.json has no valid skill section');
  }
  const files: SkillFile[] = skill.files.map((file: unknown) => {
    if (!isRecord(file) || typeof file.path !== 'string' || typeof file.sha256 !== 'string' || !SHA256.test(file.sha256)
      || typeof file.bytes !== 'number' || !Number.isSafeInteger(file.bytes) || file.bytes < 0) {
      throw new UpdateError('manifest', 'release.json lists a skill file without a valid path, sha256 and size');
    }
    return { path: file.path, sha256: file.sha256, bytes: file.bytes };
  });
  const problem = skillFileSetProblem(files);
  if (problem) throw new UpdateError('manifest', problem);

  const manifest: ReleaseManifest = { schema: 1, version: value.version, skill: { name: skill.name, files } };
  for (const key of ['source', 'tarball'] as const) {
    const entry = value[key];
    if (entry === undefined) continue;
    if (!isRecord(entry) || typeof entry.sha256 !== 'string' || !SHA256.test(entry.sha256)) {
      throw new UpdateError('manifest', `release.json has an invalid ${key} entry`);
    }
    manifest[key] = { sha256: entry.sha256 };
  }
  return manifest;
}

/** The marker the CLI writes into every skill folder it installs */
export const SKILL_MARKER = '.seomator-skill.json';

const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const WINDOWS_DEVICE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

/** Why a manifest path is unsafe to write, or null */
export function skillPathProblem(filePath: string): string | null {
  if (filePath.length === 0 || filePath.length > 200) return `Rejected skill path: ${JSON.stringify(filePath)}`;
  const segments = filePath.split('/');
  for (const segment of segments) {
    // Relative POSIX segments only: no `..`, no drive letters, no `:` streams,
    // no backslashes, no hidden files, no Windows device names.
    if (!SEGMENT.test(segment) || WINDOWS_DEVICE.test(segment)) return `Rejected skill path: ${filePath}`;
  }
  if (filePath === SKILL_MARKER) return `Rejected skill path: ${filePath} (reserved)`;
  return null;
}

/** Why a set of skill files is unsafe to install, or null */
export function skillFileSetProblem(files: SkillFile[]): string | null {
  if (!files.some((file) => file.path === 'SKILL.md')) return 'The skill has no SKILL.md';
  const seen = new Set<string>();
  let total = 0;
  for (const file of files) {
    const problem = skillPathProblem(file.path);
    if (problem) return problem;
    const folded = file.path.toLowerCase();
    if (seen.has(folded)) return `Two skill files share the path ${file.path} (ignoring case)`;
    seen.add(folded);
    if (file.bytes > SKILL_FILE_MAX_BYTES) return `${file.path} is larger than 1 MB`;
    total += file.bytes;
  }
  if (total > SKILL_TOTAL_MAX_BYTES) return 'The skill is larger than 5 MB';
  // A file and a folder of the same name cannot both exist on disk
  for (const folded of seen) {
    if ([...seen].some((other) => other.startsWith(`${folded}/`))) return `${folded} is both a file and a folder`;
  }
  return null;
}

// =============================================================================
// Fetching
// =============================================================================

/** `seomator-cli/8.1.0 (darwin; installed)`: version, OS, install kind */
export function updateUserAgent(): string {
  return `seomator-cli/${getVersion()} (${process.platform}; ${pathKind()})`;
}

let proxyAgent: Dispatcher | undefined;

/** Honour HTTPS_PROXY / HTTP_PROXY / NO_PROXY, as npm and curl do */
function proxyDispatcher(env: NodeJS.ProcessEnv = process.env): Dispatcher | undefined {
  const configured = ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy'].some((name) => env[name]?.trim());
  if (!configured) return undefined;
  proxyAgent ??= new EnvHttpProxyAgent();
  return proxyAgent;
}

/** GET a URL from the channel, capped and timed out, with errors named. */
export async function fetchChannelBytes(url: string, maxBytes: number, timeoutMs = REQUEST_TIMEOUT_MS): Promise<Uint8Array> {
  let response: Response;
  try {
    const dispatcher = proxyDispatcher();
    response = await netFetch(url, {
      headers: { 'user-agent': updateUserAgent(), accept: 'application/json, text/plain, */*' },
      signal: AbortSignal.timeout(timeoutMs),
      ...(dispatcher && { dispatcher }),
    } as RequestInit);
  } catch (error) {
    throw networkError(url, error);
  }
  if (response.status === 404) {
    await response.body?.cancel().catch(() => {});
    throw new UpdateError('not-found', `${url} does not exist (HTTP 404)`);
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new UpdateError('http', `${url} answered HTTP ${response.status}`);
  }
  try {
    return await readBodyCapped(response, maxBytes);
  } catch (error) {
    if (error instanceof BodyTooLargeError) throw new UpdateError('too-large', `${url} is larger than expected`);
    throw networkError(url, error);
  }
}

function networkError(url: string, error: unknown): UpdateError {
  const name = error instanceof Error ? error.name : '';
  if (name === 'TimeoutError' || name === 'AbortError') {
    return new UpdateError('timeout', `${url} did not answer within ${REQUEST_TIMEOUT_MS / 1000} s`);
  }
  const cause = error instanceof Error && error.cause instanceof Error ? error.cause.message : error instanceof Error ? error.message : String(error);
  const proxyHint = proxyDispatcher() ? '' : ' Behind a proxy? Set HTTPS_PROXY.';
  return new UpdateError('offline', `Could not reach ${new URL(url).origin}: ${cause}.${proxyHint}`);
}

/** Today in UTC, as YYYY-MM-DD, for comparing with manifest dates */
export function utcDate(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/**
 * Read and verify `latest.json`.
 *
 * Rejects a pointer for the wrong channel (staging data on a production base)
 * and one past its expiry date, which is how a frozen copy served by someone
 * else stops being believed. Whether its serial is new is the cache's call.
 */
export async function fetchLatest(base: UpdateBase, keys: Map<string, KeyObject>, now: Date = new Date()): Promise<LatestPointer> {
  const pointer = parseLatest(openEnvelope(await fetchChannelBytes(latestUrl(base), MANIFEST_MAX_BYTES), keys));
  if (pointer.channel !== base.channel) {
    throw new UpdateError('channel', `${latestUrl(base)} is a ${pointer.channel} pointer; this base expects ${base.channel}`);
  }
  if (pointer.expires < utcDate(now)) {
    throw new UpdateError('expired', `latest.json expired on ${pointer.expires}`);
  }
  return pointer;
}

/** Read and verify one release's manifest. Its version must be the one asked for. */
export async function fetchRelease(base: UpdateBase, keys: Map<string, KeyObject>, version: string): Promise<ReleaseManifest> {
  const release = parseRelease(openEnvelope(await fetchChannelBytes(releaseUrl(base, version), MANIFEST_MAX_BYTES), keys));
  if (release.version !== version) {
    throw new UpdateError('manifest', `releases/${version}/release.json describes ${release.version}`);
  }
  return release;
}

/**
 * Download a release's skill files and check each against its manifest.
 *
 * Every file is held in memory until all of them match, so a bad download
 * writes nothing.
 */
export async function fetchSkillFiles(base: UpdateBase, release: ReleaseManifest): Promise<Map<string, Uint8Array>> {
  const files = new Map<string, Uint8Array>();
  for (const file of release.skill.files) {
    const url = skillFileUrl(base, release.version, file.path);
    const body = await fetchChannelBytes(url, Math.max(file.bytes, 1), 15000);
    const digest = sha256Hex(body);
    if (body.byteLength !== file.bytes || digest !== file.sha256) {
      throw new UpdateError('integrity', `${file.path} does not match release.json (expected sha256 ${file.sha256.slice(0, 12)}…, got ${digest.slice(0, 12)}…). Nothing was written.`);
    }
    files.set(file.path, body);
  }
  return files;
}

export function sha256Hex(data: Uint8Array | string): string {
  return createHash('sha256').update(data).digest('hex');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
