import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { horizontalScrollRule } from './horizontal-scroll.js';
import { isClippedAway } from './markup.js';

const judge = (body: string) =>
  horizontalScrollRule.run(createTestContext(`<html><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/a.css"></head><body>${body}</body></html>`));
const TABLE = '<table style="width:880px"><tr><td>1</td></tr></table>';

describe('mobile-horizontal-scroll leaves out what a phone does not draw', () => {
  it('counts a table once when its desktop copy is hidden on a phone', async () => {
    const result = await judge(`<div class="hidden xl:grid">${TABLE}</div><div class="xl:hidden">${TABLE}</div>`);
    expect(result.message).toBe('1 element is fixed wider than a phone screen and may scroll the page sideways or be cut off at its edge');
  });

  it('skips a box its inline clip-path cuts away entirely', async () => {
    expect((await judge('<div style="width:1200px;clip-path:inset(0 0 100% 100%)"></div>')).status).toBe('not-measured');
  });

  it('still counts an element that is invisible and takes its room', async () => {
    for (const box of ['class="opacity-0"', 'aria-hidden="true"', 'class="invisible"', 'class="sm:hidden"']) {
      expect([box, (await judge(`<div ${box} style="width:900px">x</div>`)).status]).toEqual([box, 'warn']);
    }
  });

  it('still counts a box that is clipped in part', async () => {
    expect((await judge('<div style="width:1200px;clip-path:inset(0 10% 0 10%)">x</div>')).status).toBe('warn');
  });
});

describe('isClippedAway', () => {
  it.each([
    ['inset(100%)', true],
    ['inset(50%)', true],
    ['inset(0 0 100% 100%)', true],
    ['inset(0 60% 0 40% round 8px)', true],
    ['inset(0 100% 0 0)', true],
    ['inset(0)', false],
    ['inset(10px 20px)', false],
    ['inset(0 40%)', false],
    ['circle(50%)', false],
    ['none', false],
  ])('%s', (value, away) => {
    expect(isClippedAway(`width: 1200px; clip-path: ${value}`)).toBe(away);
  });
});
