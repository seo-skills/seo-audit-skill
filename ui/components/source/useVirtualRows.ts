/**
 * Draws only the rows near the screen.
 *
 * Rows wrap, so their heights are guessed until they have been drawn once.
 * The reader's place is kept as "this row, this far from the top": when a
 * guess turns out wrong, a fold opens or the window is resized, the rows
 * around that place stay where they are and the rest moves.
 */
import { useCallback, useLayoutEffect, useMemo, useReducer, useRef, useState, type RefObject, type UIEvent } from 'react';
import { flushSync } from 'react-dom';
import { heightAt, itemAt, type Item } from './model.js';

/** A list this short is drawn whole, so the browser's own find, printing and selection work on all of it */
const WHOLE = 400;
/** Pixels drawn above and below the screen */
const AROUND = 900;

export interface VirtualRows {
  scroller: RefObject<HTMLDivElement | null>;
  list: RefObject<HTMLDivElement | null>;
  /** Items to draw: from `first` up to, not including, `last` */
  first: number;
  last: number;
  /** Space of the items above and below those */
  above: number;
  below: number;
  onScroll: (event: UIEvent<HTMLElement>) => void;
  /** Bring a row into the upper part of the screen; it stays where it is when it is well in view */
  show: (place: number, always?: boolean) => void;
  /** Places at the top and the bottom of the screen, with fractions */
  view: { top: number; bottom: number };
  /** The part on screen, as shares of the strip's height */
  screen: { from: number; to: number };
  /** Where a place starts on the strip, 0 to 1. By height, as it is drawn: a row in view and its mark stand at the same part of the screen and of the box. */
  shareOf: (place: number) => number;
  /** The place at a share of the strip */
  placeAt: (share: number) => number;
}

export function useVirtualRows(
  items: readonly Item[],
  {
    guess,
    layout,
    head,
    onReader,
  }: {
    /** An item's height before it was drawn */
    guess: (item: Item) => number;
    /** Changes when every height is another one: the width, the view */
    layout: string;
    /** Height of what sticks to the top of the scroller */
    head: number;
    /** The reader scrolled, and did not jump */
    onReader: (top: number, bottom: number) => void;
  }
): VirtualRows {
  const scroller = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState({ top: 0, height: 800 });
  const [version, remeasured] = useReducer((n: number) => n + 1, 0);
  /** Heights as drawn, by place; a fold and a row at one place are told apart by the sign */
  const heights = useRef({ layout, by: new Map<number, number>() });
  if (heights.current.layout !== layout) heights.current = { layout, by: new Map() };
  /** The row the reader is at, and how far above the screen's top it starts */
  const anchor = useRef({ place: 0, above: 0 });
  /** Where the scroller was put by us */
  const put = useRef(0);

  const keyOf = (item: Item) => (item.fold ? -1 - item.place : item.place);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `layout` changes when `guess` does
  const guesses = useMemo(() => Float64Array.from(items, guess), [items, layout]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `keyOf` reads its argument alone; `version` says the heights were measured again
  const tops = useMemo(() => {
    const sums = new Float64Array(items.length + 1);
    const { by } = heights.current;
    for (let i = 0; i < items.length; i++) sums[i + 1] = sums[i]! + (by.get(keyOf(items[i]!)) ?? guesses[i]!);
    return sums;
  }, [items, guesses, version, layout]);

  /** The item at a height, and the place there with its fraction */
  const locate = (y: number): { index: number; place: number } => {
    let [low, high] = [0, items.length - 1];
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (tops[middle]! <= y) low = middle;
      else high = middle - 1;
    }
    const item = items[low];
    if (!item) return { index: 0, place: 0 };
    const share = Math.min(1, Math.max(0, (y - tops[low]!) / Math.max(1, tops[low + 1]! - tops[low]!)));
    return { index: low, place: item.place + share * (item.fold ? item.count : 1) };
  };

  const seen = Math.max(0, at.height - head);
  // A list shorter than the screen does not fill the strip either, so its marks are level with its rows
  const full = Math.max(1, tops[items.length]!, seen);
  const shareOf = useCallback((place: number) => heightAt(items, tops, place) / full, [items, tops, full]);
  const whole = items.length <= WHOLE;
  const first = whole ? 0 : Math.max(0, locate(at.top - AROUND).index);
  const last = whole ? items.length : Math.min(items.length, locate(at.top + seen + AROUND).index + 1);

  const now = useRef({ items, tops, locate, onReader, seen });
  now.current = { items, tops, locate, onReader, seen };

  const place = useCallback((top: number) => {
    const box = scroller.current;
    if (!box) return;
    if (Math.abs(box.scrollTop - top) > 0.5) box.scrollTop = top;
    put.current = box.scrollTop;
    setAt((old) => (old.top === box.scrollTop && old.height === box.clientHeight ? old : { top: box.scrollTop, height: box.clientHeight }));
  }, []);

  // After every draw: learn the heights, then put the reader's row back where it was
  useLayoutEffect(() => {
    if (!list.current || !scroller.current) return;
    const { by } = heights.current;
    let wrong = false;
    for (const element of list.current.children) {
      const index = Number((element as HTMLElement).dataset.index);
      const item = items[index];
      if (!item) continue;
      const { height } = element.getBoundingClientRect();
      if (height === 0) continue;
      if (Math.abs(height - (tops[index + 1]! - tops[index]!)) > 0.25) wrong = true;
      by.set(keyOf(item), height);
    }
    if (wrong) remeasured();
    else if (items.length > 0) place(tops[itemAt(items, anchor.current.place)]! + anchor.current.above);
  });

  useLayoutEffect(() => {
    const box = scroller.current;
    if (!box || typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(() => {
      setAt((old) => (old.height === box.clientHeight ? old : { ...old, height: box.clientHeight }));
      // A font that came late, or a line that was opened
      remeasured();
    });
    watch.observe(box);
    if (list.current) watch.observe(list.current);
    return () => watch.disconnect();
  }, []);

  const onScroll = useCallback((event: UIEvent<HTMLElement>) => {
    const box = event.currentTarget;
    const { scrollTop, clientHeight } = box;
    if (Math.abs(scrollTop - put.current) > 1) {
      const { items, tops, locate, onReader, seen } = now.current;
      const top = locate(scrollTop);
      if (items[top.index]) anchor.current = { place: items[top.index]!.place, above: scrollTop - tops[top.index]! };
      put.current = scrollTop;
      onReader(top.place, locate(scrollTop + seen).place);
    }
    // At once: a frame late, a fast scroll shows an empty band
    flushSync(() => setAt((old) => (old.top === scrollTop && old.height === clientHeight ? old : { top: scrollTop, height: clientHeight })));
  }, []);

  const show = useCallback(
    (target: number, always = false) => {
      const { items, tops, seen } = now.current;
      const box = scroller.current;
      if (!box || items.length === 0) return;
      const index = itemAt(items, target);
      const [top, bottom] = [tops[index]!, tops[index + 1]!];
      if (!always && top >= box.scrollTop && Math.min(bottom, top + seen / 2) <= box.scrollTop + seen - 8) return;
      anchor.current = { place: items[index]!.place, above: -Math.round(seen * 0.25) };
      place(top + anchor.current.above);
    },
    [place]
  );

  return {
    scroller,
    list,
    first,
    last,
    above: tops[first] ?? 0,
    below: (tops[items.length] ?? 0) - (tops[last] ?? 0),
    onScroll,
    show,
    view: { top: locate(at.top).place, bottom: locate(at.top + seen).place },
    screen: { from: at.top / full, to: (at.top + seen) / full },
    shareOf,
    // A hair further, so that the start of a row is that row and not the end of the one before
    placeAt: (share) => locate(share * full + 0.01).place,
  };
}
