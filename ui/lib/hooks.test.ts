// @vitest-environment jsdom
/** A screen that waits for the last of its reads, and not for a slow one */
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useHeld } from './hooks.js';

let root: Root;
const box = document.createElement('div');
const Screen = ({ what, pending }: { what: string; pending: boolean }) => (useHeld(what, pending) ? 'waiting' : what);
const show = (what: string, pending: boolean) => act(() => root.render(createElement(Screen, { what, pending })));
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
});

it('is drawn when its reads are in, and stays when one is read again', () => {
  show('one', true);
  expect(box.textContent).toBe('waiting');
  show('one', false);
  expect(box.textContent).toBe('one');
  show('one', true);
  expect(box.textContent).toBe('one');
});

it('is drawn without a read that takes long, and another screen waits for its own', () => {
  show('one', true);
  wait(799);
  expect(box.textContent).toBe('waiting');
  wait(1);
  expect(box.textContent).toBe('one');
  show('two', true);
  expect(box.textContent).toBe('waiting');
  wait(800);
  expect(box.textContent).toBe('two');
});
