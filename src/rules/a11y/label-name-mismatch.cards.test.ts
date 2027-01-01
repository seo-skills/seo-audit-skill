import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { labelNameMismatchRule } from './label-name-mismatch.js';

const card = (name: string) => `<a href="/a" aria-label="${name}"><h3>Our gardens</h3><p>See what grows there in spring.</p></a>`;
const BUTTON = '<button aria-label="Open the offer">Learn more</button>';
const run = async (html: string) => labelNameMismatchRule.run(createTestContext(html));

describe('a11y-label-name-mismatch on cards', () => {
  it('does not say that a card named by its heading breaks voice control', async () => {
    const one = await run(card('Read more about Our gardens'));
    expect(one).toMatchObject({
      status: 'warn',
      message: '1 control has an accessible name that holds its heading and omits the rest of its visible text',
      details: { mismatched: [{ headingInName: true }] },
    });
    expect((await run(card('About Our gardens').repeat(2))).message).toContain('2 controls have an accessible name that holds their heading');
  });

  it('still says so of a card whose heading the name leaves out, and of a button', async () => {
    for (const html of [card('Read the article'), BUTTON]) {
      expect(await run(html)).toMatchObject({ status: 'warn', message: '1 control has an accessible name that omits its visible text, breaking voice control' });
    }
  });

  it('gives both numbers where there are both', async () => {
    const both = await run(card('About Our gardens') + BUTTON.repeat(2));
    expect(both.message).toBe('3 controls have an accessible name that omits their visible text: 2 break voice control, 1 holds its heading and omits only the rest');
  });
});
