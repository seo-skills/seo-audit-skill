/**
 * `seomator skill install` and `seomator skill update`.
 *
 * The skill an agent loads should describe the CLI it drives, so both commands
 * install the skill published for the running version
 * (`releases/<version>/` on downloads.seomator.com), never "latest". Files are
 * downloaded and checked against the signed release manifest before anything
 * on disk changes.
 */
import chalk from 'chalk';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { getVersion } from '../version.js';
import { emitCommandError } from './machine-error.js';
import { openChannel, DOWNLOADS_PAGE } from '../update/check.js';
import {
  fetchRelease,
  fetchSkillFiles,
  UpdateError,
  type ReleaseManifest,
  type UpdateBase,
} from '../update/manifest.js';
import { isSourceCheckout } from '../update/install-kind.js';
import {
  defaultLocations,
  findCopies,
  forgetDir,
  installDir,
  recordDir,
  searchDirs,
  type Locations,
} from '../update/skill-paths.js';
import {
  classifyCopy,
  releaseHashes,
  skillBackupDir,
  swapInSkill,
  SkillSwapError,
  type CopyState,
} from '../update/skill-install.js';
import { compareVersions } from '../update/version.js';
import { shellQuote } from '../update/shell-quote.js';

export { shellQuote };

export interface SkillInstallOptions {
  project?: boolean;
  dir?: string;
  replace?: boolean;
  json?: boolean;
}

export interface SkillUpdateOptions {
  dir?: string;
  json?: boolean;
}

export type SkillOutcome = 'installed' | 'updated' | 'current' | 'skipped' | 'failed';

export interface SkillPathResult {
  path: string;
  outcome: SkillOutcome;
  message: string;
  code?: string;
  command?: string;
  backup?: string;
  from?: string;
}

function replaceCommand(dir: string): string {
  return `seomator skill install --dir ${shellQuote(dir)} --replace`;
}

/** Where the update files come from, for messages */
function originOf(base: UpdateBase): string {
  return new URL(base.href).host;
}

/**
 * Turn a failure to read the release into the code and sentence an agent acts on.
 *
 * A missing release folder is normal for a few minutes after `npm publish`,
 * and permanent for dev builds and prereleases; the advice differs. With
 * `installed` false there is no copy to fall back on, and the message says so.
 */
export function releaseFailure(error: unknown, version: string, base: UpdateBase, installed = true): { code: string; message: string; hint?: string } {
  if (error instanceof UpdateError && error.code === 'not-found') {
    const never = version.includes('-') || isSourceCheckout() || compareVersions(version, '8.0.1') < 0;
    return {
      code: 'skill-not-published',
      message: `No skill is published for ${version} yet. ${installed ? 'Your installed skill keeps working.' : 'Nothing was installed.'}`,
      hint: never
        ? 'This version will never have a published skill. Run: seomator self update'
        : 'If it was just released, try again in 10 minutes, at most 3 times. A build that was never released has no skill to download: copy the skill/ folder of its source instead.',
    };
  }
  if (error instanceof UpdateError && (error.code === 'signature' || error.code === 'integrity' || error.code === 'manifest')) {
    return {
      code: 'skill-verify-failed',
      message: `Couldn't verify the update files from ${originOf(base)}. ${error.detail}`,
      hint: 'Nothing was written. Run: npm i -g @seomator/seo-audit@latest',
    };
  }
  const detail = error instanceof UpdateError ? error.detail : error instanceof Error ? error.message : String(error);
  return {
    code: 'skill-update-failed',
    message: `Couldn't download the skill from ${originOf(base)}: ${detail}`,
    hint: `Nothing was written. The skill files are also listed at ${DOWNLOADS_PAGE}`,
  };
}

async function loadRelease(version: string): Promise<{ base: UpdateBase; release: ReleaseManifest; files: Map<string, Uint8Array> }> {
  const channel = openChannel();
  const release = await fetchRelease(channel.base, channel.keys, version);
  const files = await fetchSkillFiles(channel.base, release);
  return { base: channel.base, release, files };
}

/** One sentence for a copy that is left alone, and what to run */
function skippedResult(dir: string, state: CopyState): SkillPathResult {
  if (state.kind === 'git') {
    return {
      path: dir,
      outcome: 'skipped',
      code: 'skill-migration-required',
      message: `${dir} is a git checkout (installed by another tool). Replacing it moves the whole folder, history and any uncommitted changes, to a backup.`,
      command: replaceCommand(dir),
    };
  }
  if (state.kind === 'modified') {
    return {
      path: dir,
      outcome: 'skipped',
      code: 'skill-modified',
      message: `${dir} has local edits: ${state.files.slice(0, 5).join(', ')}${state.files.length > 5 ? ', …' : ''}. Replacing it backs them up first.`,
      command: replaceCommand(dir),
    };
  }
  return {
    path: dir,
    outcome: 'skipped',
    code: 'skill-migration-required',
    message: `${dir} was installed by another tool.`,
    command: replaceCommand(dir),
  };
}

/**
 * Bring one existing copy up to `release`, if that is safe.
 *
 * `replace` is only ever passed by `install --replace`, the one path that
 * may move someone else's folder aside.
 */
function updateCopy(
  dir: string,
  real: string,
  release: ReleaseManifest,
  files: Map<string, Uint8Array>,
  replace: boolean
): SkillPathResult {
  const marker = { version: release.version, files: releaseHashes(release) };
  let state: CopyState;
  try {
    state = classifyCopy(real, release);
  } catch (error) {
    return { path: dir, outcome: 'failed', code: 'skill-update-failed', message: `Couldn't read ${dir}: ${error instanceof Error ? error.message : String(error)}` };
  }

  if (state.kind === 'ours' && state.marker.version === release.version
    && Object.keys(state.marker.files).length === Object.keys(marker.files).length
    && Object.entries(marker.files).every(([file, hash]) => state.marker.files[file] === hash)) {
    return { path: dir, outcome: 'current', message: `Skill current: ${dir} (${release.version})` };
  }
  const replaceable = state.kind === 'ours' || state.kind === 'matches-release' || state.kind === 'empty';
  if (!replaceable && !replace) return skippedResult(dir, state);

  try {
    const keep = !replaceable;
    const { backup } = swapInSkill(real, files, marker, keep ? { backupDir: skillBackupDir() } : {});
    const from = state.kind === 'ours' ? state.marker.version : undefined;
    return {
      path: dir,
      outcome: 'updated',
      message: `Skill updated: ${dir}${from ? ` (${from} → ${release.version})` : ` (${release.version})`}${backup ? `. The old copy is in ${backup}` : ''}`,
      ...(from && { from }),
      ...(backup && { backup }),
    };
  } catch (error) {
    return {
      path: dir,
      outcome: 'failed',
      code: 'skill-swap-failed',
      message: `Couldn't write ${dir}: ${error instanceof SkillSwapError || error instanceof Error ? error.message : String(error)}`,
    };
  }
}

function printResults(results: SkillPathResult[]): void {
  for (const result of results) {
    const line = result.outcome === 'skipped' || result.outcome === 'failed' ? chalk.yellow(result.message) : result.message;
    console.log(line);
    if (result.command) console.log(`  Run: ${result.command}`);
  }
}

/** The exit-2 code for a set of results: failures outrank copies left alone */
function worstCode(results: SkillPathResult[]): string | null {
  const failed = results.find((result) => result.outcome === 'failed');
  if (failed) return failed.code ?? 'skill-update-failed';
  const skipped = results.find((result) => result.outcome === 'skipped');
  return skipped?.code ?? null;
}

function finish(results: SkillPathResult[], version: string, json: boolean, notes: string[] = []): void {
  const code = worstCode(results);
  if (code) {
    emitCommandError({
      json,
      code,
      message: results.filter((result) => result.outcome === 'failed' || result.outcome === 'skipped').map((result) => result.message).join(' '),
      ...(results.some((result) => result.command) && { hint: results.filter((result) => result.command).map((result) => `Run: ${result.command}`).join('  ') }),
      details: { version, skills: results },
      exitCode: 2,
    });
    if (!json) printResults(results.filter((result) => result.outcome !== 'failed' && result.outcome !== 'skipped'));
    return;
  }
  if (json) {
    console.log(JSON.stringify({ ok: true, version, skills: results, ...(notes.length > 0 && { notes }) }, null, 2));
    return;
  }
  printResults(results);
  for (const note of notes) console.log(chalk.dim(note));
}

/**
 * `seomator skill install [--project | --dir <path>] [--replace] [--json]`
 */
export async function runSkillInstall(options: SkillInstallOptions, where: Locations = defaultLocations()): Promise<void> {
  const json = Boolean(options.json);
  const version = getVersion();

  if (options.project && options.dir) {
    emitCommandError({ json, code: 'usage', message: 'Use --project or --dir, not both.', exitCode: 2 });
    return;
  }
  if (options.dir && !fs.existsSync(path.dirname(path.resolve(options.dir)))) {
    emitCommandError({ json, code: 'usage', message: `The folder above ${options.dir} does not exist.`, hint: 'Create it first, or pick another --dir.', exitCode: 2 });
    return;
  }

  const target = options.dir ? path.resolve(options.dir) : installDir(options.project ? 'project' : 'user', where);
  let real = target;
  try {
    real = fs.realpathSync(target);
  } catch {
    // not there yet
  }

  // One copy per agent: installing beside an existing copy would load both
  if (!options.dir && !options.replace) {
    const elsewhere = findCopies(where).copies.find((copy) => copy.real !== real);
    if (elsewhere) {
      emitCommandError({
        json,
        code: 'skill-exists-elsewhere',
        message: `A seo-audit skill already exists at ${elsewhere.path}.`,
        hint: `Update it: seomator skill update. Or replace it: ${replaceCommand(elsewhere.path)}`,
        details: { version, existing: elsewhere.path },
        exitCode: 2,
      });
      return;
    }
  }

  let loaded: Awaited<ReturnType<typeof loadRelease>>;
  try {
    loaded = await loadRelease(version);
  } catch (error) {
    const channel = (() => {
      try {
        return openChannel().base;
      } catch {
        return null;
      }
    })();
    if (!channel) {
      emitCommandError({ json, code: 'skill-update-failed', message: error instanceof Error ? error.message : String(error), exitCode: 2 });
      return;
    }
    emitCommandError({ json, ...releaseFailure(error, version, channel, fs.existsSync(path.join(real, 'SKILL.md'))), exitCode: 2 });
    return;
  }

  const existed = fs.existsSync(real);
  const result = updateCopy(target, real, loaded.release, loaded.files, Boolean(options.replace));
  if (result.outcome === 'updated' && !existed) {
    result.outcome = 'installed';
    result.message = `Installed the seo-audit skill ${version} in ${target}. Start a new agent session to load it.`;
  } else if (result.outcome === 'updated') {
    result.message += '. Start a new agent session to load it.';
  }
  if (options.dir && (result.outcome === 'installed' || result.outcome === 'updated' || result.outcome === 'current')) {
    if (!searchDirs(where).includes(target)) recordDir(target);
  }
  finish([result], version, json);
}

/**
 * `seomator skill update [--dir <path>] [--json]`
 *
 * Updates every copy it can find (the four places agents read, plus folders
 * installed with `--dir`), and leaves alone the ones it did not install,
 * saying for each what to run.
 */
export async function runSkillUpdate(options: SkillUpdateOptions, where: Locations = defaultLocations()): Promise<void> {
  const json = Boolean(options.json);
  const version = getVersion();

  const found = options.dir
    ? findCopies(where, [options.dir]).copies.filter((copy) => copy.path === path.resolve(options.dir as string))
    : findCopies(where).copies;
  const vanished = options.dir ? [] : findCopies(where).vanished;
  for (const gone of vanished) forgetDir(gone);
  const notes = vanished.map((gone) => `Forgot ${gone}: it no longer exists.`);

  if (found.length === 0) {
    const searched = options.dir ? [path.resolve(options.dir)] : [...searchDirs(where)];
    emitCommandError({
      json,
      code: 'skill-not-installed',
      message: 'No seo-audit skill installed.',
      hint: `Run: seomator skill install. Searched: ${searched.join(', ')}`,
      details: { version, searched, ...(notes.length > 0 && { notes }) },
      exitCode: 2,
    });
    return;
  }

  let loaded: Awaited<ReturnType<typeof loadRelease>>;
  try {
    loaded = await loadRelease(version);
  } catch (error) {
    let failure: { code: string; message: string; hint?: string };
    try {
      failure = releaseFailure(error, version, openChannel().base);
    } catch {
      failure = { code: 'skill-update-failed', message: error instanceof Error ? error.message : String(error) };
    }
    emitCommandError({
      json,
      ...failure,
      details: { version, skills: found.map((copy) => ({ path: copy.path, outcome: 'failed', code: failure.code, message: failure.message })) },
      exitCode: 2,
    });
    return;
  }

  const results = found.map((copy) => updateCopy(copy.path, copy.real, loaded.release, loaded.files, false));
  finish(results, version, json, notes);
}
