import { afterEach, describe, expect, it } from 'vitest';
import chalk from 'chalk';
import { wantsNoColor } from './no-color.js';
import { createTable } from './table.js';

const level = chalk.level;
afterEach(() => {
  chalk.level = level;
});

describe('NO_COLOR', () => {
  it('asks for no colour when it is set to anything', () => {
    expect(wantsNoColor({ NO_COLOR: '1' })).toBe(true);
    expect(wantsNoColor({ NO_COLOR: '' })).toBe(false);
    expect(wantsNoColor({})).toBe(false);
    expect(wantsNoColor({ NO_COLOR: '1', FORCE_COLOR: '1' })).toBe(false);
  });

  it('reaches tables, headings and borders included', () => {
    chalk.level = 0;
    const table = createTable({ head: ['ID'], style: { head: ['red'], border: ['grey'], compact: true } });
    table.push(['a']);
    expect(table.toString()).not.toContain('\u001b[');
    expect(table.toString()).toContain('ID');
  });
});
