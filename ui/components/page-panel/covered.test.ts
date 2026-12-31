// @vitest-environment jsdom
/**
 * Beside the list the page panel lies over its right part. The list stays in
 * use at its left; what is wholly under the panel is passed over by Tab.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { passCovered, underneath } from './covered.js';

const box = (left: number, right: number) => ({ left, right, top: 0, bottom: 10, width: right - left, height: 10 }) as DOMRect;

describe('what lies under the panel', () => {
  it('is what has no part beside it, wherever the page is scrolled to', () => {
    const panel = box(400, 1440);
    expect(underneath(box(500, 600), panel)).toBe(true);
    expect(underneath({ ...box(500, 600), top: 5000, bottom: 5010 }, panel)).toBe(true);
    // Part of it is in view
    expect(underneath(box(380, 600), panel)).toBe(false);
    expect(underneath(box(398, 600), panel)).toBe(true);
    expect(underneath(box(100, 200), panel)).toBe(false);
    // A panel that is not laid out covers nothing
    expect(underneath(box(0, 0), box(0, 0))).toBe(false);
  });
});

describe('Tab beside the panel', () => {
  const real = { rect: Element.prototype.getBoundingClientRect, rects: Element.prototype.getClientRects };
  let stop: () => void;
  const at = () => document.activeElement?.id;
  /** As a browser does it: the key, then the focus on the next stop */
  const tab = (to: string, shiftKey = false) => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey }));
    document.getElementById(to)!.focus();
  };
  beforeEach(() => {
    const left: Record<string, [number, number]> = { panel: [400, 1440], under1: [500, 600], under2: [700, 800], row2: [100, 900] };
    Element.prototype.getBoundingClientRect = function () { return box(...(left[this.id] ?? [0, 100])); };
    Element.prototype.getClientRects = function () { return (this.id === 'folded' ? [] : [box(0, 1)]) as never; };
    document.body.innerHTML = `<a id="rail" href="#">r</a><div id="screen"><a id="row1" href="#">1</a><button id="under1">x</button><button id="folded">x</button><button id="off" disabled>x</button><input id="under2"><a id="row2" href="#">2</a><button id="last">l</button></div><div id="panel"><button id="inside">i</button></div>`;
    stop = passCovered(document.getElementById('panel')!);
  });
  afterEach(() => {
    stop();
    Object.assign(Element.prototype, { getBoundingClientRect: real.rect, getClientRects: real.rects });
    document.body.innerHTML = '';
  });

  it('goes over what is covered, in both directions, and stops at what is partly in view', () => {
    tab('row1');
    expect(at()).toBe('row1');
    tab('under1');
    expect(at()).toBe('row2');
    tab('under2', true);
    expect(at()).toBe('row1');
    tab('inside');
    expect(at()).toBe('inside');
  });

  it('leaves alone a focus that no Tab gave, and everything once the panel is closed', () => {
    document.getElementById('under1')!.focus();
    expect(at()).toBe('under1');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }));
    window.dispatchEvent(new Event('pointerdown'));
    document.getElementById('under2')!.focus();
    expect(at()).toBe('under2');
    stop();
    tab('under1');
    expect(at()).toBe('under1');
  });

  it('goes into the panel when nothing of the list is left', () => {
    document.getElementById('row2')!.remove();
    document.getElementById('last')!.remove();
    tab('under1');
    expect(at()).toBe('inside');
  });

  it('gives the list its place back', () => {
    const moves: unknown[] = [];
    const scroll = window.scrollTo;
    window.scrollTo = ((to: unknown) => moves.push(to)) as never;
    tab('under1');
    window.scrollTo = scroll;
    expect(moves).toEqual([{ left: 0, top: 0, behavior: 'instant' }]);
  });
});
