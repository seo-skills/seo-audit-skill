/**
 * Rules written inside another one (CSS nesting) hold an image's place, or
 * take the hold back, as the same rules written apart do.
 */
import { describe, expect, it } from 'vitest';
import { judge, page } from './test-page.js';

const IMG = '<img src="/a.jpg" alt="A boat">';
const status = async (css: string, body = `<div class="card">${IMG}</div>`) => (await judge('images-dimensions', page(body, {}, `<style>${css}</style>`))).status;

describe('images-dimensions: nested CSS', () => {
  it.each([
    ['a rule for what is inside', '.card{color:red;img{aspect-ratio:1;width:4rem}}'],
    ['the same with a combinator', '.card{> img{aspect-ratio:1;width:4rem}}'],
    ['the same with &', '.card{& > img{aspect-ratio:1;width:4rem}}'],
    ['three deep', 'body{.card{img{aspect-ratio:1;width:4rem}}}'],
    ['lists on both sides', '.list, .card{a, img{aspect-ratio:1;width:4rem}}'],
    ['a rule inside a media query for every width', '.card{@media (min-width: 1px){img{aspect-ratio:1;width:4rem}}}'],
    ['a class around the outer rule', '.card{body &{img{aspect-ratio:1;width:4rem}}}'],
    ['what follows an inner rule', '.card img{b{color:red} aspect-ratio:1;width:4rem}'],
  ])('FIXED reads %s', async (_, css) => {
    expect(await status(css)).toBe('pass');
  });

  it.each([
    ['one for another box', '.other{img{aspect-ratio:1;width:4rem}}'],
    ['one for a direct child, where the image is deeper', '.page{& > img{aspect-ratio:1;width:4rem}}'],
    ['one only some widths get', '.card{@media (min-width: 900px){img{aspect-ratio:1;width:4rem}}}'],
    ['one for the pointer over it', '.card{&:hover img{aspect-ratio:1;width:4rem}}'],
    ['a Sass suffix', '.c{&ard img{aspect-ratio:1;width:4rem}}'],
    ['one that a later nested rule takes back', '.card img{width:40px;height:40px} .card{img{height:auto}}'],
    ['one that the more specific of its outer selectors takes back', '.card img.a{height:40px;width:40px} #none, .card{img{height:auto}}'],
    ['steps of an animation', '@keyframes grow{img{width:40px;height:40px}}'],
  ])('still warns: %s', async (_, css) => {
    expect(await status(css, `<div class="page"><div class="card">${IMG.replace('<img', '<img class="a"')}</div></div>`)).toBe('warn');
  });
});
