/**
 * How this copy of SEOmator was installed, worked out from where it sits.
 *
 * The notice and the User-Agent only need the path-based answer (`pathKind`),
 * which costs a few `existsSync` calls. `self update` also asks npm for its
 * global root, because "inside npm's global folder" is the one case where it
 * may run npm itself.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PACKAGE_NAME = '@seomator/seo-audit';

export type InstallKind = 'npm-global' | 'npx' | 'other-global' | 'project' | 'source' | 'unknown';

/** The global package managers whose installs `self update` must not touch */
const OTHER_GLOBAL_MANAGERS: Array<{ name: string; marker: string; command: string }> = [
  { name: 'pnpm', marker: '/pnpm/global/', command: `pnpm add -g ${PACKAGE_NAME}@latest` },
  { name: 'yarn', marker: '/yarn/global/', command: `yarn global add ${PACKAGE_NAME}@latest` },
  { name: 'Volta', marker: '/.volta/', command: `volta install ${PACKAGE_NAME}@latest` },
  { name: 'Bun', marker: '/.bun/install/global/', command: `bun add -g ${PACKAGE_NAME}@latest` },
];

let cachedRoot: string | null | undefined;

/**
 * The folder holding this package's package.json.
 *
 * Walks up from the running file, so it holds for `dist/cli.js`, for the
 * code-split chunks beside it and for `src/update/*.ts` under a test runner.
 */
export function packageRoot(): string | null {
  if (cachedRoot !== undefined) return cachedRoot;
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (;;) {
    const manifest = path.join(dir, 'package.json');
    try {
      if (JSON.parse(fs.readFileSync(manifest, 'utf8')).name === PACKAGE_NAME) {
        cachedRoot = dir;
        return dir;
      }
    } catch {
      // not here, or not ours; keep walking
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  cachedRoot = null;
  return null;
}

/** Forward slashes, so one set of markers matches Windows paths too */
function normalise(p: string): string {
  return p.replace(/\\/g, '/');
}

/** A source checkout carries `src/`; the published package ships only `dist/` */
export function isSourceCheckout(root: string | null = packageRoot()): boolean {
  return root !== null && fs.existsSync(path.join(root, 'src'));
}

/** `npx`, `source` or `installed`, from the path alone: no npm call */
export function pathKind(root: string | null = packageRoot()): 'npx' | 'source' | 'installed' {
  if (root === null) return 'installed';
  if (normalise(root).includes('/_npx/')) return 'npx';
  if (isSourceCheckout(root)) return 'source';
  return 'installed';
}

/** The other package manager this copy belongs to, if any */
export function otherGlobalManager(root: string): { name: string; command: string } | null {
  const normal = normalise(root);
  const match = OTHER_GLOBAL_MANAGERS.find((manager) => normal.includes(manager.marker));
  return match ? { name: match.name, command: match.command } : null;
}

/**
 * The full answer `self update` acts on.
 *
 * @param root - This package's folder
 * @param npmGlobalRoot - `npm root -g`, or null when npm could not say
 */
export function detectInstallKind(root: string | null, npmGlobalRoot: string | null): InstallKind {
  if (root === null) return 'unknown';
  const normal = normalise(root);
  if (normal.includes('/_npx/')) return 'npx';
  if (isSourceCheckout(root)) return 'source';
  if (otherGlobalManager(root)) return 'other-global';
  if (npmGlobalRoot && isInside(root, npmGlobalRoot)) return 'npm-global';
  if (normal.includes('/node_modules/')) return 'project';
  return 'unknown';
}

/** Whether `child` is `parent` or below it, comparing real paths */
export function isInside(child: string, parent: string): boolean {
  const real = (p: string): string => {
    try {
      return fs.realpathSync(p);
    } catch {
      return path.resolve(p);
    }
  };
  const relative = path.relative(real(parent), real(child));
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}
