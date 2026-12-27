import * as os from 'node:os';

/** Render a home directory as `~` so a screenshot does not leak a username */
export function tildePath(absolute: string): string {
  const home = os.homedir();
  return absolute.startsWith(home) ? `~${absolute.slice(home.length)}` : absolute;
}
