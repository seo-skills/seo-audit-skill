import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { lazyHeroInHtml } from './lazy-hero.js';

const hero = (body: string) => lazyHeroInHtml(createTestContext(`<body>${body}</body>`));
const img = (src: string, rest = 'width="1200" height="675"') => `<img src="${src}" alt="" ${rest}>`;
const LAZY = img('/lazy.jpg', 'width="1200" height="675" loading="lazy"');
const H1 = '<h1>Boats</h1>';

describe('the lazy hero the HTML shows', () => {
  it('is the large image right after the H1', () => {
    expect(hero(H1 + LAZY)).toEqual({ src: '/lazy.jpg', where: 'is the first large image after the H1' });
  });

  it.each([
    ['a large image above the H1 loads at once', img('/top.jpg') + H1 + LAZY],
    ['it is in a dialog', `${H1}<div role="dialog">${LAZY}</div>`],
    ['it is in a modal component', `${H1}<product-modal>${LAZY}</product-modal>`],
    ['it is a portrait in a small box', `${H1}<div class="h-12 w-12 rounded-full">${LAZY}</div>`],
    ['it is an avatar', `${H1}<div class="post-author-avatar">${LAZY}</div>`],
    ['only its alt text has the word cover', `${H1}<img src="/a.jpg?w=237" alt="A book cover" loading="lazy">`],
  ])('is none when %s', (_, body) => {
    expect(hero(body)).toBeNull();
  });

  it.each([
    ['a logo above the H1', img('/logo.png') + H1 + LAZY],
    ['a menu above the H1', `<div class="global-nav__features">${img('/news.jpg')}</div>${H1}${LAZY}`],
    ['a box that grows on wide screens', `${H1}<div class="h-12 w-12 md:h-96 md:w-full">${LAZY}</div>`],
    ['a portrait before it', `${H1}<div class="avatar">${img('/me.jpg')}</div>${LAZY}`],
  ])('is still found with %s', (_, body) => {
    expect(hero(body)?.src).toBe('/lazy.jpg');
  });

  it('is the one above the H1 when that one is lazy too', () => {
    expect(hero(img('/top.jpg', 'width="1200" height="675" loading="lazy"') + H1 + LAZY)).toEqual({ src: '/top.jpg', where: 'is the first large image, above the H1' });
  });
});
