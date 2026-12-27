/** Ids are the page's own text: none may break, or steer, the selector it is put in */
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { ariaLabelsRule } from './aria-labels.js';
import { formLabelsRule } from './form-labels.js';

const run = async (html: string) => {
  const context = createTestContext(`<!doctype html><html><body>${html}</body></html>`);
  return { form: await formLabelsRule.run(context), aria: await ariaLabelsRule.run(context) };
};

describe('ids in selectors', () => {
  it("finds the label of React's generated ids", async () => {
    const { form } = await run('<span id=":r1:">Name</span><input type="text" aria-labelledby=":r1:"><label for=":r2:">Mail</label><input type="text" id=":r2:">');
    expect(form.status).toBe('pass');
  });

  it('reads quotes and backslashes as text', async () => {
    const { form } = await run(`<label for='a"b\\c'>Mail</label><input type="text" id='a"b\\c'>`);
    expect(form.status).toBe('pass');
  });

  it('does not run a selector written in an id', async () => {
    const nested = `x"]${':not('.repeat(8000)}a${')'.repeat(8000)},[y="`;
    const { form, aria } = await run(`<label>other</label><input type="text" id='${nested}'><a href="/x" id='${nested}'></a>`);
    expect(form.status).not.toBe('pass');
    expect(aria.status).not.toBe('pass');
  });
});
