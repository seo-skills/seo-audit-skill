import chalk from 'chalk';

/**
 * Flags for features this build does not have.
 *
 * `--refresh` on `crawl` bypasses a cache. The link cache holds external link
 * statuses, which only `audit` checks, so a crawl has nothing to bypass: every
 * crawl already fetches every page fresh. On `audit` the flag is real.
 *
 * It stays parseable on `crawl` so a script that passes it keeps running; it was
 * already getting a full fresh crawl, and still will. It is out of `--help`,
 * because advertising a flag for a feature that does not exist is the defect.
 * Anyone who passes it is told.
 */
export const UNIMPLEMENTED_FLAGS: Array<{ key: string; flags: string; on: Array<'audit' | 'crawl'> }> = [
  { key: 'refresh', flags: '-r, --refresh', on: ['crawl'] },
];

/**
 * Say on stderr that a flag the caller passed does nothing.
 *
 * stderr, not stdout, so a redirected report still contains only the report.
 */
export function warnUnimplementedFlags(options: Record<string, unknown>, command: 'audit' | 'crawl'): void {
  for (const { key, flags, on } of UNIMPLEMENTED_FLAGS) {
    if (options[key] === true && on.includes(command)) {
      console.error(
        chalk.yellow(
          `Warning: ${flags} is not implemented and has no effect. ` +
            'Every crawl already fetches every page fresh.'
        )
      );
    }
  }
}
