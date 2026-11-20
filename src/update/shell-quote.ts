/**
 * Quote a value for a POSIX shell.
 *
 * Every command the CLI prints for a person or an agent to paste goes through
 * this when it carries a path: an agent runs these hints as written, so a
 * folder named `x; rm -rf ~` must stay one argument.
 */
export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}
