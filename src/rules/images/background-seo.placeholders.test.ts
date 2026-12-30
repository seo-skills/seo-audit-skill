/** Backgrounds that stand behind an image, or outside the page's content */
import { describe, expect, it } from 'vitest';
import { document, judge } from './test-page.js';

const background = async (body: string) => judge('images-background-seo', document(body));
const six = (one: (n: number) => string) => [1, 2, 3, 4, 5, 6].map(one).join('');

describe('images-background-seo: what an image shows while it loads', () => {
  it('reads an inline image with quotes of the other kind inside it', async () => {
    const blur = `background-image:url(&quot;data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 8 5'%3E%3Cfilter id='b' x='(1)'/%3E%3C/svg%3E&quot;)`;
    const { status, details } = await background(`<main>${six(() => `<div style="${blur}"></div>`)}</main>`);
    expect([status, details?.['count']]).toEqual(['pass', 0]);
  });

  it('leaves out the background of an image, a picture and a video player', async () => {
    for (const tag of ['img alt="A"', 'picture', 'lite-youtube', 'lite-vimeo']) {
      expect((await background(`<main>${six((n) => `<${tag} style="background-image:url(/cover-${n}.jpg)"></${tag.split(' ')[0]}>`)}</main>`)).status, tag).toBe('pass');
    }
  });

  it('leaves out a 1x1 or blurred copy, and an icon of a browser extension', async () => {
    const box = (url: (n: number) => string) => `<main>${six((n) => `<div style="background-image:url(${url(n)})"></div>`)}</main>`;
    expect((await background(box((n) => `//cdn.example.com/files/shoe${n}_1x1.jpg?v=17`))).status).toBe('pass');
    expect((await background(box((n) => `https://img.example.com/p${n}.jpg?w=32&amp;blur=200`))).status).toBe('pass');
    expect((await background(box((n) => `moz-extension://88c9f447/icons/${n}.png`))).status).toBe('pass');
    expect((await background(box((n) => `/photos/blur-${n}.jpg?w=1600`))).status).toBe('fail');
  });
});

describe('images-background-seo: pictures outside the content', () => {
  const cards = six((n) => `<span style="background-image:url(/card-${n}.jpg)"></span>`);

  it('warns, and does not call them important, when the content holds none of them', async () => {
    const { status, message } = await background(`<div class="menu">${cards}</div><main><p>Text</p></main>`);
    expect(status).toBe('warn');
    expect(message).toContain("none in the page's main content");
    const swatches = six((n) => `<li title="Colour ${n}" onclick="pick(${n})" style="background:url(/swatch-${n}.jpg)"></li>`);
    expect((await background(`<ul>${swatches}</ul>`)).status).toBe('warn');
  });

  it('still fails for photos of the content, marked as content or not', async () => {
    expect((await background(`<main>${cards}</main>`)).status).toBe('fail');
    expect((await background(`<div class="gallery">${cards}</div>`)).status).toBe('fail');
  });
});
