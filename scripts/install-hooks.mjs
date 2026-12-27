/**
 * Points git at `.githooks/`, so that a push runs the checks first.
 *
 * `npm run build` runs this first. It is not a `prepare` script: npm then warns
 * everyone who installs the package file about a script the package does not
 * ship. It must not fail a build, and it changes nothing where there is no clone (an unpacked source archive, also
 * one inside another repository) or where git already runs hooks of its owner's.
 */
import { execFileSync } from 'node:child_process';
import { readdirSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HOOKS = '.githooks';
const root = realpathSync(join(dirname(fileURLToPath(import.meta.url)), '..'));

function git(...args) {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}

function ownHooks() {
  try {
    return readdirSync(resolve(root, git('rev-parse', '--git-common-dir') ?? '', 'hooks')).filter((name) => !name.endsWith('.sample') && !name.startsWith('.'));
  } catch {
    return [];
  }
}

const top = git('rev-parse', '--show-toplevel');
if (top && realpathSync(top) === root) {
  const set = git('config', '--get', 'core.hooksPath');
  const own = set ? [] : ownHooks();
  if (set && set !== HOOKS) {
    console.log(`The checks before a push are not installed: core.hooksPath is ${set}. To use them: git config core.hooksPath ${HOOKS}`);
  } else if (own.length > 0) {
    console.log(`The checks before a push are not installed: this clone has hooks of its own (${own.join(', ')}). To use them instead: git config core.hooksPath ${HOOKS}`);
  } else if (!set && git('config', '--local', 'core.hooksPath', HOOKS) !== null) {
    console.log('A push now runs lint, types, tests and docs checks first (.githooks/pre-push).');
  }
}
