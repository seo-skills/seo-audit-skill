import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { RunState } from './audit-session.js';
import { STATE_GAP_MS, followState } from './paced-state.js';

let publish: (state: Partial<RunState>) => void;
const unsubscribe = vi.fn();
const sent: Array<Partial<RunState>> = [];
let stop: () => void;

beforeEach(() => {
  vi.useFakeTimers();
  sent.length = 0;
  const subscribe = (listener: (state: RunState) => void) => {
    publish = (state) => listener(state as RunState);
    return unsubscribe;
  };
  stop = followState({ subscribe }, (state) => sent.push(state));
});
afterEach(() => vi.useRealTimers());

const running = (activity: string, more: Partial<RunState> = {}) => ({ runId: 'r1', status: 'running', phase: 'auditing', activity, ...more }) as Partial<RunState>;

it('sends the latest of many states, not each one', () => {
  for (let i = 0; i < 10_000; i++) publish(running(`rule ${i}`));
  expect(sent.map((state) => state.activity)).toEqual(['rule 0']);
  vi.advanceTimersByTime(STATE_GAP_MS);
  expect(sent.map((state) => state.activity)).toEqual(['rule 0', 'rule 9999']);
  vi.advanceTimersByTime(10 * STATE_GAP_MS);
  expect(sent).toHaveLength(2);
});

it('sends the end of a run and a new phase at once, and nothing older after it', () => {
  publish(running('a'));
  publish(running('b'));
  publish(running('c', { phase: 'saving' as RunState['phase'] }));
  publish(running('d', { phase: 'saving' as RunState['phase'] }));
  publish({ runId: 'r1', status: 'complete', phase: 'done', activity: null });
  expect(sent.map((state) => state.activity)).toEqual(['a', 'c', null]);
  vi.advanceTimersByTime(10 * STATE_GAP_MS);
  expect(sent).toHaveLength(3);
});

it('sends nothing once stopped', () => {
  publish(running('a'));
  publish(running('b'));
  stop();
  vi.advanceTimersByTime(10 * STATE_GAP_MS);
  expect(sent).toHaveLength(1);
  expect(unsubscribe).toHaveBeenCalled();
});
