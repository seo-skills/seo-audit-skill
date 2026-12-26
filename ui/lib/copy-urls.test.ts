// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { copyWholeUrls } from './copy-urls.js';

const RAW = 'https://shop.test/%C3%A7anta/deri';
/** As a list draws it: decoded, and cut to its column */
const address = `<span class="url-text" data-url="${RAW}"><span class="sr-only">https://shop.test</span><span>/ça…</span><span>/deri</span></span>`;
const stop = copyWholeUrls();
afterEach(() => (document.body.innerHTML = ''));

/** Selects, presses copy, and says what a clipboard would have got: null where the browser copies as it is */
function copied(html: string, select: (range: Range) => void): { plain: string; html: string } | null {
  document.body.innerHTML = html;
  const range = document.createRange();
  select(range);
  document.getSelection()!.removeAllRanges();
  document.getSelection()!.addRange(range);
  const got: Record<string, string> = {};
  const event = Object.assign(new Event('copy', { bubbles: true, cancelable: true }), { clipboardData: { setData: (type: string, text: string) => (got[type] = text) } });
  document.body.dispatchEvent(event);
  return event.defaultPrevented ? { plain: got['text/plain']!, html: got['text/html']! } : null;
}
const all = (range: Range) => range.selectNodeContents(document.body);

describe('copying an address', () => {
  it('gives the whole address as it is stored, also from a part of a cut one', () => {
    expect(copied(address, all)!.plain).toBe(RAW);
    expect(copied(address, (range) => range.selectNodeContents(document.querySelector('.url-text')!.lastChild!))!.plain).toBe(RAW);
  });

  it('does so within what is around it, and keeps rows a table', () => {
    const got = copied(`<table><tbody><tr><td>${address}</td><td>200</td></tr><tr><td>x</td></tr></tbody></table>`, (range) => range.selectNode(document.querySelector('tr')!))!;
    expect(got.plain).toContain(RAW);
    expect(got.plain).toContain('200');
    expect(got.html).toMatch(/<table><tbody><tr>.*%C3%A7anta/);
    expect(got.html).not.toContain('…');
  });

  it('leaves everything else to the browser', () => {
    expect(copied('<p>no address</p>', all)).toBeNull();
    // A few words of an address in a sentence are those words
    expect(copied(`<p><span data-url="${RAW}">https://shop.test/çanta/deri</span></p>`, (range) => {
      const text = document.querySelector('[data-url]')!.firstChild!;
      range.setStart(text, 18);
      range.setEnd(text, 23);
    })).toBeNull();
    // Nothing stays behind in the document
    copied(address, all);
    expect(document.body.children).toHaveLength(1);
  });

  it('ends with the window', () => {
    stop();
    expect(copied(address, all)).toBeNull();
  });
});
