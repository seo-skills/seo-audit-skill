/**
 * `NO_COLOR` (https://no-color.org): set to anything, output has no colour.
 *
 * chalk leaves the variable to the program, so it was read by nobody. Imported
 * first by `cli.ts`, before any module colours a constant. `FORCE_COLOR` wins,
 * as it does in Node itself.
 */
import chalk, { chalkStderr } from 'chalk';

/** Whether the environment asks for output without colour */
export function wantsNoColor(env: NodeJS.ProcessEnv): boolean {
  return !!env['NO_COLOR'] && env['FORCE_COLOR'] === undefined;
}

if (wantsNoColor(process.env)) {
  chalk.level = 0;
  chalkStderr.level = 0;
}
