import * as cheerio from 'cheerio';
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { interstitialsRule } from './interstitials.js';

const COVERS = 'class="fixed top-0 right-0 bottom-0 left-0 z-50"';
const OFFER = '<section><h2>Take 20% off</h2><form><input type="email"></form></section>';
const page = (body: string): string => `<html><body><main>Content</main>${body}</body></html>`;
const verdict = async (body: string, rendered?: string): Promise<string> =>
  (await interstitialsRule.run(createTestContext(page(body), rendered === undefined ? {} : { rendered$: cheerio.load(page(rendered)) }))).status;

describe('mobile-interstitials, a window a framework shows', () => {
  it.each([
    ['cloaked, its state in a script', `<div id="offer" ${COVERS} x-cloak x-data="offer()" x-show="open">${OFFER}</div>`],
    ['cloaked around the layer', `<div x-cloak x-data="offer()" x-show="isOpen()"><div ${COVERS}>${OFFER}</div></div>`],
    ['closed by its state, without a cloak', `<div x-data="{ open: false }"><button @click="open = true">Offer</button><div ${COVERS} x-show="open">${OFFER}</div></div>`],
    ['closed by a script on the page', `<div ${COVERS} x-data="offer()" x-show="open">${OFFER}</div><script>function offer() { return { open: false, show() { this.open = true } } }</script>`],
  ])('is closed: %s', async (_, body) => {
    expect(await verdict(body)).toBe('pass');
  });

  it.each([
    ['its state starts open', `<div ${COVERS} x-cloak x-data="{ open: true }" x-show="open">${OFFER}</div>`],
    ['a script on the page starts it open', `<div ${COVERS} x-cloak x-data="offer()" x-show="open">${OFFER}</div><script>function offer() { return { open: true } }</script>`],
    ['it opens itself after a moment', `<div ${COVERS} x-cloak x-data="{ open: false }" x-init="setTimeout(() => open = true, 500)" x-show="open">${OFFER}</div>`],
    ['it shows while nobody dismissed it', `<div ${COVERS} x-data="{ dismissed: false }" x-show="!dismissed">${OFFER}</div>`],
    ['the cloak only waits for the script', `<div ${COVERS} x-cloak>${OFFER}</div>`],
    ['nothing says how it starts', `<div ${COVERS} x-show="open">${OFFER}</div>`],
  ])('is open: %s', async (_, body) => {
    expect(await verdict(body)).toBe('fail');
  });

  it('takes the rendered page over the source', async () => {
    const source = `<div id="offer" ${COVERS} x-cloak x-data="offer()" x-show="open">${OFFER}</div>`;
    expect(await verdict(source, `<div id="offer" ${COVERS} x-data="offer()" x-show="open">${OFFER}</div>`)).toBe('fail');
    expect(await verdict(source, `<div id="offer" ${COVERS} style="display: none">${OFFER}</div>`)).toBe('pass');
    // Written open, closed by a script as it loads
    const plain = `<div id="offer" ${COVERS}>${OFFER}</div>`;
    expect(await verdict(plain, `<div id="offer" ${COVERS} style="display: none">${OFFER}</div>`)).toBe('pass');
    expect(await verdict(plain, plain)).toBe('fail');
  });
});
