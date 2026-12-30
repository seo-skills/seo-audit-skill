import { createRequire } from 'node:module';
import type Database from 'better-sqlite3';

/**
 * better-sqlite3 is a compiled module, and it cannot be used in three ordinary
 * cases: it could not be compiled on this machine, so npm left it out (it is an
 * optional dependency, for an audit runs without it); npm was told not to run
 * install scripts, so it was never downloaded or built; and Node.js was upgraded
 * after SEOmator was installed. The second reads as thirteen paths that were
 * tried, the third as a module version mismatch; none says what to do.
 */
export class DatabaseModuleError extends Error {
  readonly code = 'database-module';
  readonly hint: string;

  constructor(cause: unknown) {
    super(`The database module (better-sqlite3) is not installed for this Node.js (${process.version})`, { cause });
    this.name = 'DatabaseModuleError';
    this.hint =
      'Reinstall SEOmator with this Node.js: npm install -g @seomator/seo-audit --allow-scripts=better-sqlite3' +
      (process.versions.modules === '115'
        ? '. Node.js 20 has no ready-made build of the module, so npm compiles it, which needs Python and a C++ compiler; Node.js 22 or later does not'
        : '');
  }
}

/** Whether an error says the compiled module is missing or was built for another Node.js */
export function isModuleLoadError(error: unknown): boolean {
  const { message = '', code } = (error ?? {}) as { message?: string; code?: string };
  return (
    code === 'ERR_DLOPEN_FAILED' ||
    (code === 'MODULE_NOT_FOUND' && message.includes('better-sqlite3')) ||
    /Could not locate the bindings file|NODE_MODULE_VERSION|better_sqlite3\.node/.test(message)
  );
}

// Not an `import`: one of a module that is not there would stop every command as it starts
const require = createRequire(import.meta.url);

/** Open a SQLite file; every one SEOmator uses is opened here */
export function openDatabase(file: string, options?: Database.Options): Database.Database {
  try {
    const Module = require('better-sqlite3') as typeof Database;
    return new Module(file, options);
  } catch (error) {
    throw isModuleLoadError(error) ? new DatabaseModuleError(error) : error;
  }
}
