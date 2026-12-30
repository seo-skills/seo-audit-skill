/** The whole list as a strip, by height as it is drawn: where it changed, where the search text is, and which part is on screen */

import type { KeyboardEvent, PointerEvent } from 'react';
import type { Mark } from './model.js';

const percent = (share: number): string => `${Math.round(Math.min(1, Math.max(0, share)) * 1e4) / 100}%`;

/** Where a piece starts that is never drawn less than `least` pixels tall: at the end of a long page it still stands on the strip */
const startOf = (share: number, least: number): string => `min(${percent(share)}, 100% - ${least}px)`;

export function PositionStrip({
  marks,
  matches,
  from,
  to,
  head,
  label,
  onJump,
  onStep,
}: {
  marks: readonly Mark[];
  /** Places of search matches, 0 to 1 */
  matches: readonly number[];
  /** The part on screen, 0 to 1 */
  from: number;
  to: number;
  /** Height of what sticks to the top of the list: the strip starts under it, level with the rows */
  head: number;
  /** Where the reader is, in words */
  label: string;
  /** Go to a place, 0 to 1 */
  onJump: (share: number) => void;
  /** Go to the next or the previous stop */
  onStep: (by: 1 | -1) => void;
}) {
  const jump = (event: PointerEvent<HTMLElement>) => {
    const { clientTop, clientHeight } = event.currentTarget;
    const y = event.clientY - event.currentTarget.getBoundingClientRect().top - clientTop;
    const share = Math.min(0.9999, Math.max(0, y / Math.max(1, clientHeight)));
    if (event.type !== 'pointerdown') return onJump(share);
    // A press beside a mark means the mark: they are a few pixels tall
    const off = (mark: Mark) => Math.max(mark.top - share, share - mark.top - mark.height, 0);
    const near = marks.reduce<Mark | null>((best, mark) => (best && off(best) <= off(mark) ? best : mark), null);
    onJump(near && off(near) * clientHeight <= 6 ? Math.min(Math.max(share, near.top), near.top + near.height * 0.999) : share);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const { key } = event;
    if (key === 'ArrowDown' || key === 'ArrowRight') onStep(1);
    else if (key === 'ArrowUp' || key === 'ArrowLeft') onStep(-1);
    else if (key === 'Home') onJump(0);
    else if (key === 'End') onJump(0.9999);
    else return;
    event.preventDefault();
  };
  return (
    <div
      role="slider"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label="Place in the page"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(from * 100)}
      aria-valuetext={label}
      className="src-strip"
      style={head > 0 ? { marginTop: head - 1, borderTopWidth: 1 } : undefined}
      onKeyDown={onKeyDown}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture?.(event.pointerId);
        jump(event);
      }}
      onPointerMove={(event) => {
        if (event.buttons & 1 && event.currentTarget.hasPointerCapture?.(event.pointerId)) jump(event);
      }}
    >
      <span className="src-strip-view" style={{ top: startOf(from, 10), height: percent(Math.max(0.01, to - from)) }} />
      {matches.map((share) => (
        <span key={share} className="src-strip-match" style={{ top: percent(share) }} />
      ))}
      {marks.map(({ top, height, before, after }) => (
        <span key={top} className="src-strip-mark" style={{ top: startOf(top, 4), height: percent(height) }}>
          {before && <span className="is-before" />}
          {after && <span className="is-after" />}
        </span>
      ))}
    </div>
  );
}
