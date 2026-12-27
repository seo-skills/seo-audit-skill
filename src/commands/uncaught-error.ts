import { classifyError } from '../shared/classify-error.js';
import { DatabaseModuleError } from '../storage/open-database.js';
import { getGlobalDir } from '../storage/paths.js';
import type { CommandFailure } from './machine-error.js';

/** Set to anything to print the stack trace of an error no command expected */
export const DEBUG_ENV = 'SEOMATOR_DEBUG';

/** Whether a command line asks for JSON, read from its words: the options may never have been parsed */
export function wantsJson(args: readonly string[]): boolean {
  return /(^| )(-j|--json|(-f|--format)[ =](nd)?json)( |$)/.test(args.join(' '));
}

/** Whether an error came from opening or using the data directory */
function isStorageError(error: unknown): error is Error {
  if (!(error instanceof Error)) return false;
  if (error.name === 'SqliteError') return true;
  const { path } = error as NodeJS.ErrnoException;
  return typeof path === 'string' && path.startsWith(getGlobalDir());
}

/**
 * An error that reached the top of the program, as every command reports one:
 * a message, what to do, and exit 2 (the run could not happen). Exit 1 means a
 * gate failed, which is what Node's own code for an uncaught error looked like.
 */
export function describeUncaught(error: unknown): Omit<CommandFailure, 'json'> {
  if (error instanceof DatabaseModuleError) {
    return { code: error.code, message: error.message, hint: error.hint, exitCode: 2 };
  }
  if (isStorageError(error)) {
    return {
      code: 'storage',
      message: `The stored data in ${getGlobalDir()} could not be used: ${error.message}`,
      hint: 'Check that folder and its permissions, or set SEOMATOR_HOME to another one. `seomator self doctor` checks it.',
      exitCode: 2,
    };
  }
  const { code, message, hint, details } = classifyError(error);
  return {
    code,
    message,
    hint: hint ?? (code === 'unknown' ? `Run it again with ${DEBUG_ENV}=1 to see where this came from.` : undefined),
    ...(details && { details }),
    exitCode: 2,
  };
}
