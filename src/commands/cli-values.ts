/** Values of the CLI's options, read and checked before a command runs */
import { InvalidArgumentError } from 'commander';
import { hostPatternProblem } from '../crawler/scope.js';

/**
 * A whole number between `min` and `max`.
 *
 * All of it has to be one: `parseInt` reads "50x" as 50, and a typo then runs
 * as another crawl than the one meant.
 */
export function parseIntValue(value: string, name: string, min: number, max: number): number {
  const parsed = /^\s*[+-]?\d+\s*$/.test(value) ? Number(value) : NaN;
  if (Number.isNaN(parsed) || parsed < min || parsed > max) {
    throw new InvalidArgumentError(`${name} must be between ${min} and ${max}`);
  }
  return parsed;
}

/** The hosts of `--hosts` and `--exclude-hosts`, comma-separated */
export function parseHosts(value: string): string[] {
  const hosts = value.split(',').map((host) => host.trim()).filter(Boolean);
  for (const host of hosts) {
    const problem = hostPatternProblem(host);
    if (problem) throw new InvalidArgumentError(`"${host}" ${problem}`);
  }
  return hosts;
}
