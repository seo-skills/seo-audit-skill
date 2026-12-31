import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { ariaValidRule } from './aria-valid.js';
import { tableCaptionRule } from './table-caption.js';
import { tableHeadersRule } from './table-headers.js';

const statuses = async (html: string) => [
  (await tableHeadersRule.run(createTestContext(html))).status,
  (await tableCaptionRule.run(createTestContext(html))).status,
];
const photo = (name: string) => `<td><p><img src="/${name}.jpg" alt=""></p><p>${name}</p></td>`;
const tick = '<td><img src="/tick.svg" alt="Yes"></td>';

describe('a table that is a grid of pictures', () => {
  it('FIXED needs no headers and no caption', async () => {
    const rows = ['ABCD', 'EFG'].map((row) => `<tr>${[...row].map(photo).join('')}${row.length < 4 ? '<td>&nbsp;</td>' : ''}</tr>`).join('');
    expect(await statuses(`<table>${rows}</table>`)).toEqual(['pass', 'pass']);
  });

  it('is not a comparison whose rows are named in text, nor one with headers', async () => {
    const row = (name: string) => `<tr><td>${name}</td>${tick}${tick}</tr>`;
    expect((await statuses(`<table>${row('Storage')}${row('Support')}</table>`))[0]).toBe('fail');
    const headed = `<table><tr><th>${'Photo'}</th><th>Name</th></tr><tr>${photo('a')}${photo('b')}</tr><tr><th>Second</th>${photo('c')}</tr></table>`;
    expect((await statuses(headed))[1]).toBe('warn');
  });

  it('is not one where a cell holds a control or an icon drawn in the page', async () => {
    expect((await statuses(`<table><tr>${photo('a')}<td><input></td></tr><tr>${photo('b')}<td><svg></svg></td></tr></table>`))[0]).toBe('fail');
  });
});

describe('a11y-aria-valid: what it says of a role', () => {
  const message = async (html: string) => {
    const result = await ariaValidRule.run(createTestContext(html));
    expect(result.status).toBe('fail');
    return result.message;
  };
  const OLD = '<div role="doc-biblioentry">A</div>';
  it('FIXED does not call a deprecated one invalid or ignored', async () => {
    const said = await message(OLD);
    expect(said).toContain('1 deprecated ARIA role found (doc-biblioentry)');
    expect(said).not.toMatch(/invalid|ignored/);
    expect(await message(OLD.repeat(2))).toContain('2 deprecated ARIA roles found (doc-biblioentry)');
  });
  it('says it of an invalid one, and counts the two apart', async () => {
    expect(await message('<div role="nope">A</div>')).toBe('1 invalid ARIA role or attribute found — this is ignored by assistive technology');
    expect(await message(`<div role="nope">A</div>${OLD}`)).toMatch(/^1 invalid ARIA role .*; 1 deprecated ARIA role/);
  });
});
