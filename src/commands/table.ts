import chalk from 'chalk';
import Table from 'cli-table3';

type TableOptions = NonNullable<ConstructorParameters<typeof Table>[0]>;

/**
 * A terminal table, coloured only when the rest of the output is.
 *
 * cli-table3 decides about colour by itself, from other signs than chalk, so a
 * table kept its red headings where every other line was plain.
 */
export function createTable(options: TableOptions): Table.Table {
  if (chalk.level > 0) return new Table(options);
  return new Table({ ...options, style: { ...options.style, head: [], border: [] } });
}
