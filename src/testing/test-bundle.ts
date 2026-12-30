/**
 * The CLI bundled from source, for tests that need it in a process of its own
 * (a small heap, a kill). Not a test file itself.
 */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { build } from 'tsup';
import type { Plugin } from 'esbuild';

const root = resolve(__dirname, '../..');

/** `import x from 'pkg/file.woff2?inline'` as a data URL, as the CLI build reads it */
const inlineAssets: Plugin = {
  name: 'inline-assets',
  setup(esbuild) {
    const require = createRequire(join(root, 'package.json'));
    esbuild.onResolve({ filter: /\?inline$/ }, (args) => ({
      path: require.resolve(args.path.replace(/\?inline$/, ''), { paths: [args.resolveDir] }),
      namespace: 'inline-asset',
    }));
    esbuild.onLoad({ filter: /.*/, namespace: 'inline-asset' }, (args) => ({
      contents: `export default ${JSON.stringify(`data:font/woff2;base64,${readFileSync(args.path).toString('base64')}`)};`,
      loader: 'js',
    }));
  },
};

/**
 * Bundle the CLI into a new folder under node_modules/.cache, so its packages
 * resolve. The caller removes the folder.
 *
 * @returns The folder; `cli.js` in it is the CLI
 */
export async function bundleCli(prefix: string): Promise<string> {
  const cache = join(root, 'node_modules', '.cache');
  mkdirSync(cache, { recursive: true });
  const dir = mkdtempSync(join(cache, prefix));
  // Read as ES modules, as the package's own folder is: nothing under
  // node_modules inherits its "type", and Node before 22.7 does not guess
  writeFileSync(join(dir, 'package.json'), '{"type":"module"}');
  await build({
    config: false,
    silent: true,
    entry: { cli: join(root, 'src/cli.ts') },
    format: ['esm'],
    platform: 'node',
    outDir: dir,
    dts: false,
    clean: false,
    esbuildPlugins: [inlineAssets],
  });
  return dir;
}
