import Database from 'better-sqlite3';

/**
 * better-sqlite3 is a compiled module, and it is there but unusable in two
 * ordinary cases: npm was told not to run install scripts, so it was never
 * downloaded or built, and Node.js was upgraded after SEOmator was installed.
 * The first reads as thirteen paths that were tried, the second as a module
 * version mismatch; neither says what to do.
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
    /Could not locate the bindings file|NODE_MODULE_VERSION|better_sqlite3\.node/.test(message)
  );
}

/** Open a SQLite file; every one SEOmator uses is opened here */
export function openDatabase(file: string, options?: Database.Options): Database.Database {
  try {
    return new Database(file, options);
  } catch (error) {
    throw isModuleLoadError(error) ? new DatabaseModuleError(error) : error;
  }
}
