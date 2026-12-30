/**
 * Images that need no alt text, caption or size of their own, and alt texts
 * and file names that say nothing. Beside each is the case it must not hide.
 */
import { describe, expect, it } from 'vitest';
import { judge, page } from './test-page.js';

const result = (rule: string, body: string, head = '') => judge(rule, page(body, {}, head));
const status = async (rule: string, body: string, head = '') => (await result(rule, body, head)).status;

describe('images-alt-present: an image no browser draws', () => {
  it.each([
    ['the fallback of a video', '<video src="/a.mp4"><img src="/a.jpg"></video>', 'pass'],
    ['a slider\'s hidden record of a file', '<div style="display:none"><img width="0" height="0" data-src="/a.jpg"></div>', 'pass'],
    ['the same record in a box that shows', '<div><img width="0" height="0" data-src="/a.jpg"></div>', 'fail'],
    ['a hidden image with a file of its own', '<div style="display:none"><img width="600" height="400" src="/a.jpg"></div>', 'fail'],
    ['an image beside the video', '<video src="/a.mp4"></video><img src="/a.jpg">', 'fail'],
  ])('%s: %s -> %s', async (_, body, expected) => {
    expect(await status('images-alt-present', body)).toBe(expected);
  });
});
