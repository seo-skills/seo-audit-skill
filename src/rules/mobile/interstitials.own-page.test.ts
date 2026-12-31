import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { interstitialsRule } from './interstitials.js';

const TEXT = '<p>A paragraph of the page, long enough to read for a while.</p>'.repeat(20);
const run = async (body: string) => (await interstitialsRule.run(createTestContext(`<html><body>${body}</body></html>`))).status;

describe('mobile-interstitials, a loading screen of a streamed page', () => {
  const loading = '<div class="fixed inset-0 z-50">Loading</div>';
  const streamed = (part: string, move: string) => `<!--$?--><template id="B:0"></template>${loading}<!--/$--><div hidden id="S:0">${part}</div>${move}`;
  const move = '<script>$RC("B:0","S:0")</script>';

  it('is gone when the same HTML replaces it', async () => {
    expect(await run(streamed(`<main>${TEXT}</main>`, move))).toBe('pass');
  });

  it('covers the page when nothing replaces it', async () => {
    expect(await run(streamed(`<main>${TEXT}</main>`, ''))).toBe('fail');
  });

  it('does not hide a window that is streamed in', async () => {
    expect(await run(streamed(`<main>${TEXT}</main><div class="fixed inset-0">Join our newsletter</div>`, move))).toBe('fail');
  });
});

describe('mobile-interstitials, a box over the screen that holds the page', () => {
  const layer = (inside: string, attributes = '') => `<div class="fixed inset-0" ${attributes}>${inside}</div>`;

  it('is where the page scrolls', async () => {
    expect(await run(`<a href="#m">Skip</a>${layer(`<main><h1>Guide</h1>${TEXT}</main>`)}`)).toBe('pass');
    expect(await run(layer(`<h1>Guide</h1>${TEXT}`))).toBe('pass');
  });

  it.each([
    ['a greeting with a title over a long page', `${layer('<h1>Welcome</h1><p>Join our list</p>')}<div>${TEXT}</div>`],
    ['a window beside the main content', `<main>${TEXT}</main>${layer(`<h2>Offer</h2>${TEXT.repeat(2)}`)}`],
    ['a titled window beside the main content of a short page', `<main><h2>Our wines</h2></main>${layer('<h1>Join our list</h1><p>Get ten percent off your first order.</p>')}`],
    ['the same beside role="main"', `<div role="main"><h2>Our wines</h2></div>${layer('<h1>Join our list</h1><p>Get ten percent off your first order.</p>')}`],
    ['a dialog on a page with little text', `<div id="app"></div>${layer('<h1>Are you over 18?</h1><p>Enter</p>', 'role="dialog"')}`],
    ['a newsletter window on a page with little text', `<div id="app"></div>${layer('<h1>Join us</h1><form><input></form>', 'id="newsletter"')}`],
    ['a title over a page kept hidden', `${layer('<h1>Are you over 18?</h1>')}<div style="display:none">${TEXT}</div>`],
  ])('is not %s', async (_, body) => {
    expect(await run(body)).toBe('fail');
  });
});
