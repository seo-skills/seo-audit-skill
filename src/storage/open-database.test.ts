import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import { DatabaseModuleError, isModuleLoadError, openDatabase } from './open-database.js';

describe('openDatabase', () => {
  it('opens a database', () => {
    const db = openDatabase(':memory:');
    expect(db.prepare('SELECT 1 AS n').get()).toEqual({ n: 1 });
    db.close();
  });

  it('knows a module that was never built, or built for another Node.js', () => {
    expect(isModuleLoadError(new Error('Could not locate the bindings file. Tried:\n → /x/build/better_sqlite3.node'))).toBe(true);
    expect(
      isModuleLoadError(
        Object.assign(new Error("The module '/x' was compiled against a different Node.js version using\nNODE_MODULE_VERSION 137."), {
          code: 'ERR_DLOPEN_FAILED',
        })
      )
    ).toBe(true);
  });

  it('recognises the module npm left out because it could not be compiled', () => {
    const missing = (name: string) => Object.assign(new Error(`Cannot find module '${name}'`), { code: 'MODULE_NOT_FOUND' });
    expect(isModuleLoadError(missing('better-sqlite3'))).toBe(true);
    expect(isModuleLoadError(missing('other'))).toBe(false);
  });

  it('is loaded nowhere as the program starts', () => {
    const root = fileURLToPath(new URL('../..', import.meta.url));
    const files = ['src', 'electron'].flatMap((dir) => readdirSync(join(root, dir), { recursive: true, encoding: 'utf8' }).map((file) => join(root, dir, file)));
    const loading = files.filter((file) => /(?<!\.test)\.ts$/.test(file) && /^import (?!type ).*from 'better-sqlite3'/m.test(readFileSync(file, 'utf8')));
    expect(loading).toEqual([]);
  });

  it('leaves every other failure as it is', () => {
    expect(isModuleLoadError(new Error('unable to open database file'))).toBe(false);
    expect(isModuleLoadError(undefined)).toBe(false);
    expect(() => openDatabase('/no/such/folder/audits.db')).toThrow(/directory does not exist/);
  });

  it('says which Node.js and what to run, on one line each', () => {
    const error = new DatabaseModuleError(new Error('x'));
    expect(error.message).toContain(process.version);
    expect(error.message).not.toContain('\n');
    expect(error.hint).toContain('npm install -g @seomator/seo-audit');
  });
});
