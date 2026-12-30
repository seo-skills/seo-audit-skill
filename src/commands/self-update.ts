/**
 * `seomator self update [--check] [--json]`
 *
 * Learns the newest version from downloads.seomator.com (or from npm when
 * that cannot be reached), then updates the way this copy was installed. Only
 * a global npm install is updated in place; every other kind gets the exact
 * command to run, because updating someone else's package manager behind its
 * back is how installs end up half-broken.
 *
 * After npm replaces the package, this process must not load another file
 * from it: npm has just swapped the code-split chunks in `dist/`. Every import
 * here is static, and the skill update runs in the new CLI as a child.
 */
import chalk from 'chalk';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { getVersion } from '../version.js';
import { getServeFilePath } from '../dashboard/token.js';
import { emitCommandError } from './machine-error.js';
import { DOWNLOADS_PAGE, openChannel, refresh, toCachedError } from '../update/check.js';
import type { CachedError } from '../update/cache.js';
import {
  detectInstallKind,
  otherGlobalManager,
  packageRoot,
  PACKAGE_NAME,
  type InstallKind,
} from '../update/install-kind.js';
import { compareVersions, isValidVersion } from '../update/version.js';
import { shellQuote } from '../update/shell-quote.js';

export interface SelfUpdateOptions {
  check?: boolean;
  json?: boolean;
}

const EACCES_GUIDE = 'https://docs.npmjs.com/resolving-eacces-permissions-errors-when-installing-packages-globally';
const SHELL_ON_WINDOWS = process.platform === 'win32';

/** `npm <args>`, its stdout trimmed, or null */
function npmOutput(args: string[]): string | null {
  // npm is npm.cmd on Windows, which Node only spawns through a shell. The
  // arguments here are constants, so the shell has nothing to interpret.
  const result = spawnSync('npm', args, { encoding: 'utf8', timeout: 20000, shell: SHELL_ON_WINDOWS, stdio: ['ignore', 'pipe', 'ignore'] });
  return result.status === 0 && result.stdout.trim() ? result.stdout.trim() : null;
}

interface Latest {
  version: string;
  source: 'downloads' | 'npm';
  withdrawn: string[];
}

/**
 * The newest version: the signed pointer first, npm when the channel is down.
 *
 * npm users must never depend on R2 being up, so an unreachable or unverified
 * channel falls back to npm's own `latest` tag.
 */
async function findLatest(json: boolean): Promise<{ latest: Latest | null; channelError?: CachedError }> {
  let channelError: CachedError | undefined;
  try {
    const result = await refresh(openChannel());
    if (result.pointer) {
      return { latest: { version: result.pointer.version, source: 'downloads', withdrawn: result.pointer.withdrawn } };
    }
    channelError = result.error;
  } catch (error) {
    channelError = toCachedError(error, new Date());
  }
  if (!json) console.error(chalk.dim(channelNote(channelError)));
  const fromNpm = npmOutput(['view', PACKAGE_NAME, 'version']);
  if (fromNpm && isValidVersion(fromNpm)) {
    return { latest: { version: fromNpm, source: 'npm', withdrawn: [] }, ...(channelError && { channelError }) };
  }
  return { latest: null, ...(channelError && { channelError }) };
}

/**
 * Why npm is asked instead. An answer that failed its signature is not an
 * unreachable server, and someone looking into it must not be told so.
 */
export function channelNote(error: CachedError | undefined): string {
  const unreachable = !error || ['offline', 'timeout', 'http'].includes(error.code);
  const what = unreachable
    ? "Couldn't reach downloads.seomator.com"
    : `Ignored what downloads.seomator.com answered (${error.detail})`;
  return `${what}; asking npm for the latest version.`;
}

/** The project folder an install sits in: everything before node_modules */
function projectOf(root: string): string {
  const index = root.replace(/\\/g, '/').lastIndexOf('/node_modules/');
  return index === -1 ? root : root.slice(0, index);
}

/** What to run to update a copy installed this way */
export function updateCommand(kind: InstallKind, version: string, root: string | null): string {
  switch (kind) {
    case 'npm-global':
    case 'unknown':
      return `npm install -g ${PACKAGE_NAME}@${version}`;
    case 'npx':
      return `npx -y ${PACKAGE_NAME}@latest <command>`;
    case 'other-global':
      return (root && otherGlobalManager(root)?.command) ?? `npm install -g ${PACKAGE_NAME}@${version}`;
    case 'project':
      return root ? `cd ${shellQuote(projectOf(root))} && npm install ${PACKAGE_NAME}@${version}` : `npm install ${PACKAGE_NAME}@${version}`;
    case 'source':
      return `npm install -g ${PACKAGE_NAME}@${version}`;
  }
}

/** Why this copy is not updated in place */
function manualReason(kind: InstallKind, root: string | null): string {
  switch (kind) {
    case 'npx':
      return 'This copy runs through npx, which fetches a fresh one when asked for @latest.';
    case 'other-global':
      return `This copy was installed with ${(root && otherGlobalManager(root)?.name) ?? 'another package manager'}.`;
    case 'project':
      return "This copy belongs to a project's dependencies.";
    case 'source':
      return `This is a source checkout. Get the source archive from ${DOWNLOADS_PAGE}, or install from npm.`;
    case 'npm-global':
      return 'Updating from inside the CLI is not supported on Windows yet.';
    case 'unknown':
      return 'This copy was not installed by npm, so it is not updated in place.';
  }
}

/** A `seomator serve` from this install that is still running */
function liveServe(): number | null {
  try {
    const { pid } = JSON.parse(fs.readFileSync(getServeFilePath(), 'utf8'));
    if (typeof pid !== 'number' || pid === process.pid) return null;
    process.kill(pid, 0);
    return pid;
  } catch {
    return null;
  }
}

/** Run npm. JSON mode captures its output so stdout stays one document. */
function runNpm(args: string[], json: boolean): Promise<{ status: number | null; output: string; missing: boolean }> {
  return new Promise((resolve) => {
    const child = spawn('npm', args, { shell: SHELL_ON_WINDOWS, stdio: json ? ['ignore', 'pipe', 'pipe'] : 'inherit' });
    let output = '';
    child.stdout?.on('data', (chunk) => (output += chunk));
    child.stderr?.on('data', (chunk) => (output += chunk));
    child.on('error', (error: NodeJS.ErrnoException) => resolve({ status: null, output: error.message, missing: error.code === 'ENOENT' }));
    child.on('close', (status) => resolve({ status, output, missing: false }));
  });
}

interface SkillReport {
  path: string;
  outcome: string;
  code?: string;
  message?: string;
  command?: string;
}

/**
 * Update the skill with the CLI that was just installed.
 *
 * Its own `skill update --json` knows the skill that matches it; this process
 * only knows the old one. A skill problem never undoes the CLI update.
 */
function updateSkillsWith(cliPath: string): SkillReport[] {
  const result = spawnSync(process.execPath, [cliPath, 'skill', 'update', '--json'], {
    encoding: 'utf8',
    timeout: 60000,
    env: { ...process.env, SEOMATOR_NO_UPDATE_CHECK: '1' },
  });
  try {
    const document = JSON.parse(result.stdout);
    if (document.ok && Array.isArray(document.skills)) return document.skills;
    if (document.code === 'skill-not-installed') return [];
    if (Array.isArray(document.details?.skills)) return document.details.skills;
    return [{ path: '(all)', outcome: 'failed', code: document.code ?? 'skill-update-failed', message: document.message, command: 'seomator skill update' }];
  } catch {
    return [{ path: '(all)', outcome: 'failed', code: 'skill-update-failed', message: 'The new version could not update the skill.', command: 'seomator skill update' }];
  }
}

/** Warn when the `seomator` on PATH is not the copy npm just updated */
function pathShadow(updatedCli: string): string | null {
  const which = spawnSync(SHELL_ON_WINDOWS ? 'where' : 'which', ['seomator'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const first = which.status === 0 ? which.stdout.split(/\r?\n/)[0]?.trim() : '';
  if (!first) return null;
  try {
    const onPath = fs.realpathSync(first);
    return onPath === fs.realpathSync(updatedCli) ? null : onPath;
  } catch {
    return null;
  }
}

export async function runSelfUpdate(options: SelfUpdateOptions): Promise<void> {
  const json = Boolean(options.json);
  const current = getVersion();
  const root = packageRoot();
  const npmRoot = npmOutput(['root', '-g']);
  const kind = detectInstallKind(root, npmRoot);

  const { latest, channelError } = await findLatest(json);
  if (!latest) {
    emitCommandError({
      json,
      code: 'update-check-failed',
      message: `Couldn't learn the latest version: ${channelError?.detail ?? 'neither downloads.seomator.com nor npm answered'}`,
      hint: 'Check your connection (and HTTPS_PROXY behind a proxy), then try again.',
      details: { current, kind, ...(channelError && { lastError: channelError }) },
      exitCode: 2,
    });
    return;
  }

  const order = compareVersions(latest.version, current);
  const withdrawn = latest.withdrawn.includes(current);
  const updateAvailable = order > 0 || (withdrawn && order !== 0);
  const command = updateCommand(kind, latest.version, root);
  const status = withdrawn ? 'withdrawn' : order > 0 ? 'available' : order < 0 ? 'ahead' : 'current';
  const sentence =
    status === 'withdrawn'
      ? `SEOmator ${current} was withdrawn; ${latest.version} replaces it.`
      : status === 'available'
        ? `SEOmator ${latest.version} is out (you have ${current}).`
        : status === 'ahead'
          ? `You have ${current}; the published version is ${latest.version}.`
          : `SEOmator ${current} is the latest.`;

  if (options.check) {
    if (json) {
      console.log(JSON.stringify({ current, latest: latest.version, status, kind, source: latest.source, command: updateAvailable ? command : null, lastError: channelError ?? null }, null, 2));
    } else {
      console.log(sentence);
      if (updateAvailable) console.log(`Run: ${kind === 'npm-global' || kind === 'unknown' ? 'seomator self update' : command}`);
    }
    process.exitCode = updateAvailable ? 1 : 0;
    return;
  }

  if (!updateAvailable) {
    if (json) console.log(JSON.stringify({ ok: true, cli: { status, current, latest: latest.version, source: latest.source }, skills: [] }, null, 2));
    else console.log(sentence);
    return;
  }

  if (kind !== 'npm-global' || SHELL_ON_WINDOWS) {
    emitCommandError({
      json,
      code: 'manual-update-required',
      message: `${sentence} ${manualReason(kind, root)}`,
      hint: `Run: ${command}`,
      details: { current, latest: latest.version, kind, command },
      exitCode: 2,
    });
    return;
  }

  const servePid = liveServe();
  if (servePid && !json) {
    console.error(chalk.yellow(`A seomator serve is running (pid ${servePid}). Stop it and start it again after the update.`));
  }
  if (!json) console.log(`Updating SEOmator ${current} → ${latest.version} with npm…`);

  const npmArgs = ['install', '-g', `${PACKAGE_NAME}@${latest.version}`];
  const npm = await runNpm(npmArgs, json);
  if (npm.status !== 0) {
    const eacces = /EACCES|permission denied/i.test(npm.output);
    emitCommandError({
      json,
      code: npm.missing ? 'manual-update-required' : 'npm-install-failed',
      message: npm.missing
        ? 'npm was not found on PATH.'
        : `npm exited with ${npm.status ?? 'an error'}. The install may be partial.`,
      hint: [
        `Run: npm install -g ${PACKAGE_NAME}@${latest.version}`,
        eacces ? `npm could not write to its global folder; change npm's prefix instead of using sudo: ${EACCES_GUIDE}` : '',
        npm.missing ? '' : `Check the result with: seomator --version and npm ls -g ${PACKAGE_NAME}`,
      ].filter(Boolean).join('  '),
      details: { current, latest: latest.version, npmExit: npm.status, npmPrefix: npmOutput(['prefix', '-g']), ...(json && { npmOutput: npm.output.slice(-4000) }) },
      exitCode: 2,
    });
    return;
  }

  const installed = path.join(npmRoot as string, ...PACKAGE_NAME.split('/'));
  let installedVersion = latest.version;
  try {
    installedVersion = JSON.parse(fs.readFileSync(path.join(installed, 'package.json'), 'utf8')).version ?? latest.version;
  } catch {
    // npm reported success; trust it
  }
  const newCli = path.join(installed, 'dist', 'cli.js');
  const skills = updateSkillsWith(newCli);
  const shadow = pathShadow(newCli);

  if (json) {
    console.log(JSON.stringify({
      ok: true,
      cli: { status: 'updated', from: current, to: installedVersion, source: latest.source, ...(shadow && { pathShadow: shadow }) },
      skills,
    }, null, 2));
    return;
  }

  console.log(chalk.green(`SEOmator updated to ${installedVersion}.`));
  for (const skill of skills) {
    if (skill.outcome === 'updated' || skill.outcome === 'current' || skill.outcome === 'installed') {
      console.log(skill.message ?? `Skill ${skill.outcome}: ${skill.path}`);
    } else {
      console.log(chalk.yellow(`Skill ${skill.outcome}: ${skill.message ?? skill.path}`));
      if (skill.command) console.log(`  Run: ${skill.command}`);
    }
  }
  if (shadow) {
    console.log(chalk.yellow(`Your PATH runs seomator from ${shadow}, not the copy npm just updated (${newCli}).`));
  }
  console.log(chalk.dim('If an MCP client runs seomator mcp, restart it to load the new version.'));
}
