/**
 * The one tip of every chart. A mark says what it is in `data-tip` (see `tip`
 * in model.ts); this draws it at the pointer, or over a mark the keyboard is
 * on. It repeats what is written beside the chart or in the mark's label, so
 * nobody needs it to read a number. It stands once in the app.
 */

import { useEffect, useRef } from 'react';
import './charts.css';

const GAP = 12;
const EDGE = 8;

export function ChartTips() {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Written past React: it follows the pointer
    const hide = () => {
      if (box.current) box.current.hidden = true;
    };
    const show = (mark: HTMLElement, x: number, top: number) => {
      const element = box.current;
      if (!element) return;
      element.textContent = mark.dataset.tip ?? '';
      element.hidden = false;
      const { width, height } = element.getBoundingClientRect();
      element.style.left = `${Math.max(EDGE, Math.min(document.documentElement.clientWidth - width - EDGE, x - width / 2))}px`;
      element.style.top = `${top - height - GAP < EDGE ? top + 2 * GAP : top - height - GAP}px`;
    };
    const markOf = (target: EventTarget | null) => (target instanceof Element ? target.closest<HTMLElement>('[data-tip]') : null);
    const onMove = (event: PointerEvent) => {
      const mark = event.pointerType === 'touch' ? null : markOf(event.target);
      if (mark) show(mark, event.clientX, event.clientY);
      else hide();
    };
    const onFocus = (event: FocusEvent) => {
      const mark = markOf(event.target);
      if (!mark?.matches(':focus-visible')) return hide();
      const { left, width, top } = mark.getBoundingClientRect();
      show(mark, left + width / 2, top);
    };
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') hide();
    };
    document.addEventListener('pointermove', onMove, { passive: true });
    document.addEventListener('focusin', onFocus);
    document.addEventListener('focusout', hide);
    document.addEventListener('click', hide);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', hide, { passive: true });
    return () => {
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('focusout', hide);
      document.removeEventListener('click', hide);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', hide);
    };
  }, []);
  return <div ref={box} className="chart-tip" aria-hidden="true" hidden />;
}
