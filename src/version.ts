import { readFileSync } from 'node:fs';

/**
 * The running package version, read from package.json rather than hardcoded.
 *
 * The published layout is dist/cli.js with package.json one level up, so this
 * resolves to the root manifest and can never drift from the released version.
 * Every entry point bundles to dist/, so the relative path holds regardless of
 * which source file asks.
 *
 * Falls back gracefully if the manifest cannot be read.
 *
 * A bundle that does not sit one level below package.json (the desktop app's
 * main process runs from dist-electron/main/) has the version stamped in at
 * build time as `__SEOMATOR_VERSION__` instead; without it the relative read
 * finds no manifest and every desktop audit was stored as engine 0.0.0.
 */
declare const __SEOMATOR_VERSION__: string | undefined;

export function getVersion(): string {
  if (typeof __SEOMATOR_VERSION__ === 'string' && __SEOMATOR_VERSION__) return __SEOMATOR_VERSION__;
  try {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    return typeof pkg.version === 'string' ? pkg.version : '0.0.0';
  } catch {
    return '0.0.0';
  }
}
