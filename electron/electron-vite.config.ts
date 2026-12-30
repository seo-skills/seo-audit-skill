import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import react from '@vitejs/plugin-react';
// @ts-expect-error -- plain .mjs plugin, no types needed
import { designTokens } from '../scripts/vite-plugin-tokens.mjs';
// @ts-expect-error -- plain .mjs plugin, no types needed
import { inlineAssets } from '../scripts/vite-plugin-inline-assets.mjs';
import tailwindcss from '@tailwindcss/vite';
import { resolve } from 'path';
import { readFileSync, realpathSync } from 'fs';
import { searchForWorkspaceRoot, type BuildOptions } from 'vite';

// The engine version the main process reports: it runs from
// dist-electron/main/, where src/version.ts cannot find package.json
const pkgVersion: string = JSON.parse(readFileSync(resolve(__dirname, '../package.json'), 'utf8')).version;

// electron-vite types its build options from a Vite 6 type the installed Vite 5
// does not have, so `outDir` is unknown to it. These are Vite's own options
// under a type both versions accept.
const build = (outDir: string, entry: string): BuildOptions & { externalizeDeps?: boolean; isolatedEntries?: boolean } => ({
  outDir,
  rollupOptions: { input: resolve(__dirname, entry) },
});

export default defineConfig({
  main: {
    // The main process renders the HTML report, which carries its fonts inline
    plugins: [externalizeDepsPlugin(), inlineAssets()],
    define: {
      __SEOMATOR_VERSION__: JSON.stringify(pkgVersion),
    },
    build: build('dist-electron/main', 'main/index.ts'),
    resolve: {
      alias: {
        '@core': resolve(__dirname, '../src'),
      },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: build('dist-electron/preload', 'preload/index.ts'),
  },
  // The renderer lives in `ui/`, outside `electron/`, because the web
  // dashboard serves the same React app. Electron is one host of it, not its
  // owner.
  renderer: {
    root: resolve(__dirname, '../ui'),
    build: build(resolve(__dirname, '../dist-electron/renderer'), '../ui/index.html'),
    plugins: [designTokens(), react(), tailwindcss()],
    server: {
      fs: {
        // A git worktree often links node_modules from the main checkout; the
        // bundled fonts then resolve outside the worktree and Vite refuses them.
        // The real path is the same directory in an ordinary checkout.
        allow: [searchForWorkspaceRoot(process.cwd()), realpathSync(resolve(__dirname, '../node_modules'))],
      },
    },
    resolve: {
      alias: {
        '@renderer': resolve(__dirname, '../ui'),
        '@core': resolve(__dirname, '../src'),
      },
    },
  },
});
