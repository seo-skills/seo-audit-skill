/**
 * What a test can hold a spaced queue to on any machine.
 *
 * Two requests may arrive closer together than their gap: on a busy machine
 * the first one's timer fires late and the next one's does not. What never
 * happens is a request before its slot, and slot k is at least k gaps after
 * anything seen before the queue began. A request that takes no turn brings
 * every later one forward, so it shows too.
 */

/** A timer counts whole milliseconds and may fire one early; a clock read rounds down */
export const CLOCK_MS = 2;

/** By how many milliseconds the earliest of `times` came before its slot; at most `CLOCK_MS` when all are spaced */
export function aheadOfSlot(from: number, times: readonly number[], gapMs: number): number {
  return Math.max(...[...times].sort((a, b) => a - b).map((at, k) => from + k * gapMs - at));
}
