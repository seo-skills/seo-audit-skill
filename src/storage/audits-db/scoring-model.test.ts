import { describe, it, expect } from 'vitest';
import type { AuditRunOptions } from '../../types.js';
import { compareRunProfiles } from './run-profile.js';
import {
  describeScoringModelChange,
  scoringModelChanges,
  scoringModelLabel,
  scoringVersionOf,
} from './scoring-model.js';

const points = (...versions: Array<number | null>) => versions.map((scoringVersion) => ({ scoringVersion }));

describe('scoring model of a stored audit', () => {
  it('reads the recorded version, and null when there is none', () => {
    expect(scoringVersionOf({ scoringVersion: 5 })).toBe(5);
    expect(scoringVersionOf({})).toBeNull();
    expect(scoringVersionOf(null)).toBeNull();
    expect(scoringVersionOf(undefined)).toBeNull();
  });

  it('never shows a guessed number for an unrecorded model', () => {
    expect(scoringModelLabel(null)).toBe('not recorded');
    expect(scoringModelLabel(5)).toBe('5');
  });
});

describe('scoring model changes along a history', () => {
  it('marks the first point of each new model', () => {
    expect(scoringModelChanges(points(4, 4, 5, 5, 6))).toEqual([
      { index: 2, previous: 4, current: 5 },
      { index: 4, previous: 5, current: 6 },
    ]);
  });

  it('marks nothing when every point used one model', () => {
    expect(scoringModelChanges(points(5, 5, 5))).toEqual([]);
    expect(scoringModelChanges(points())).toEqual([]);
  });

  it('counts an unrecorded model next to a recorded one as a change', () => {
    // As compare does when both audits kept their run options: "not recorded → 5"
    expect(scoringModelChanges(points(null, 5))).toEqual([{ index: 1, previous: null, current: 5 }]);
  });

  it('still marks the change where compare finds none, next to an audit that kept no run options', () => {
    // compareRunProfiles() calls a pair comparable when either side has no
    // run options at all (stored before 3.4.0): an unknown profile is not a
    // known difference. The history marks the change all the same.
    const recorded = { scoringVersion: 5 } as AuditRunOptions;
    expect(compareRunProfiles(null, recorded)).toEqual([]);
    expect(compareRunProfiles({} as AuditRunOptions, recorded)).toMatchObject([
      { option: 'scoring model', previous: 'not recorded', current: '5', material: true },
    ]);
    expect(scoringModelChanges(points(null, 5))).toHaveLength(1);
  });

  it('cannot tell two unrecorded models apart, so does not mark them', () => {
    expect(scoringModelChanges(points(null, null, 5))).toEqual([{ index: 2, previous: null, current: 5 }]);
  });

  it('names both models', () => {
    expect(describeScoringModelChange({ previous: 4, current: 5 })).toBe('4 → 5');
    expect(describeScoringModelChange({ previous: null, current: 5 })).toBe('not recorded → 5');
  });
});
