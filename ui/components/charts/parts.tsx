/** Small pieces the charts share: a mark that may be a link, a change, a status shape, and one Tab stop for many marks */

import { useState, type KeyboardEvent, type ReactNode } from 'react';
import { Link, type LinkProps } from 'react-router-dom';
import { StatusShape } from '../Status.js';
import { isWrong, statusOf, toneWord, type ChartChange, type ChartTone } from './model.js';

/** A link when it leads somewhere, and the same box when it does not */
export function Mark({ to, children, ...rest }: Omit<LinkProps, 'to'> & { to: string | null; children?: ReactNode }) {
  return to ? (
    <Link to={to} {...rest}>
      {children}
    </Link>
  ) : (
    <span {...(rest as React.HTMLAttributes<HTMLSpanElement>)}>{children}</span>
  );
}

/** The shape that goes with a colour, and its word for a screen reader; nothing for a count */
export function Tone({ tone }: { tone: ChartTone }) {
  return isWrong(tone) ? (
    <>
      <span className="chart-shape">
        <StatusShape status={statusOf(tone)} />
      </span>
      <span className="sr-only">{toneWord(tone)}</span>
    </>
  ) : null;
}

export function ChangeMark({ change, unknown = 'not known before' }: { change: ChartChange | null; /** Why there is none, in place of the dash for a screen reader */ unknown?: string }) {
  return change ? (
    <span style={{ color: change.color }}>
      <span aria-hidden="true">{change.short}</span>
      <span className="sr-only">{change.words}</span>
    </span>
  ) : (
    <Dash words={unknown} />
  );
}

export const Dash = ({ words }: { words: string }) => (
  <span className="text-[var(--color-text-muted)]">
    <span aria-hidden="true">–</span>
    <span className="sr-only">{words}</span>
  </span>
);

const STEPS: Record<string, (at: number, last: number) => number> = {
  ArrowRight: (at, last) => Math.min(at + 1, last),
  ArrowDown: (at, last) => Math.min(at + 1, last),
  ArrowLeft: (at) => Math.max(at - 1, 0),
  ArrowUp: (at) => Math.max(at - 1, 0),
  Home: () => 0,
  End: (_, last) => last,
};

/**
 * Many marks, one Tab stop: the arrow keys, Home and End go through them.
 *
 *   const rove = useRove(points.length - 1);
 *   <div {...rove.group}>{points.map((p, i) => <button {...rove.item(i)} />)}</div>
 */
export function useRove(start = 0) {
  const [at, setAt] = useState(start);
  return {
    group: {
      onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
        const step = STEPS[event.key];
        if (!step || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
        const marks = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-rove]')];
        const here = marks.indexOf(document.activeElement as HTMLElement);
        if (here < 0) return;
        event.preventDefault();
        marks[step(here, marks.length - 1)]!.focus();
      },
    },
    /** `index` is the place of the mark among all of the group's */
    item: (index: number) => ({ 'data-rove': '', tabIndex: index === at ? 0 : -1, onFocus: () => setAt(index) }),
  };
}
