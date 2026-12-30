/**
 * The compare page and the trend chart mark a change of scoring model.
 *
 * Rendered to static markup in node: no DOM is needed to see what the
 * components draw and say.
 */
import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { TrendChart } from './TrendChart.js';
import { ScoringModelNote, scoringModelSentence } from './ScoringModelNote.js';
import { Delta } from '../pages/ComparePage.js';
import { siteMenuHint } from '../pages/HomePage.js';
import type { DomainSummary, ScoreTrendPointDto, StoredComparison } from '../../src/dashboard/contract.js';

function points(...rows: Array<[score: number, scoringVersion: number | null, engineVersion?: string]>): ScoreTrendPointDto[] {
  return rows.map(([score, scoringVersion, engineVersion = '8.0.1'], index) => ({
    auditId: `a${index}`,
    score,
    date: new Date(Date.UTC(2026, 10, index + 1)).toISOString(),
    engineVersion,
    scoringVersion,
  }));
}

const chart = (data: ScoreTrendPointDto[]) => renderToStaticMarkup(createElement(TrendChart, { points: data }));
const count = (html: string, needle: string) => html.split(needle).length - 1;

describe('trend chart', () => {
  it('draws one unbroken line when every audit used one model', () => {
    const html = chart(points([70, 5], [72, 5], [75, 5]));
    expect(count(html, '<polyline')).toBe(1);
    expect(html).not.toContain('data-scoring-model-change');
    expect(html).not.toContain('scoring model');
  });

  it('breaks the line where the model changes and names both models', () => {
    const html = chart(points([70, 4, '8.0.1'], [72, 4, '8.0.1'], [85, 5, '9.0.0'], [84, 5, '9.0.0']));
    // Two segments: 70–72 and 85–84, nothing joining 72 to 85
    expect(count(html, '<polyline')).toBe(2);
    expect(count(html, 'data-scoring-model-change')).toBe(1);
    expect(html).toContain('>4 → 5</text>');
    expect(html).toContain('aria-label="Score history: 70, 72; scoring model 4 → 5; 85, 84"');
    expect(html).toContain('The line breaks where the scoring model changed (4 → 5)');
    // The engine changed at the same audit; the model rule replaces its marker
    expect(html).not.toContain('var(--color-warn)');
  });

  it('keeps the engine marker where only the engine changed', () => {
    const html = chart(points([70, 5, '8.0.0'], [72, 5, '8.0.1'], [75, 5, '8.0.1']));
    expect(html).toContain('var(--color-warn)');
    expect(html).not.toContain('data-scoring-model-change');
  });

  it('says "not recorded" for an audit stored without a model', () => {
    const html = chart(points([60, null], [62, null], [80, 5]));
    expect(html).toContain('not recorded → 5');
    expect(count(html, 'data-scoring-model-change')).toBe(1);
    // A lone point after the break is a dot, not a line
    expect(count(html, '<polyline')).toBe(1);
  });

  it('marks every change when the model changes more than once', () => {
    const html = chart(points([60, 4], [70, 5], [71, 5], [80, 6]));
    expect(count(html, 'data-scoring-model-change')).toBe(2);
    expect(html).toContain('(4 → 5, 5 → 6)');
  });

  it('names the model in the tooltip of the first point after a change', () => {
    const html = chart(points([70, 4], [72, 4], [85, 5]));
    expect(html).toMatch(/<title>85\/100 · [^<]* · scoring model 4 → 5<\/title>/);
  });
});

describe('compare page notice', () => {
  const base: Pick<StoredComparison, 'scoringVersions' | 'scoringModelChanged' | 'engineChanged' | 'previous' | 'current'> = {
    scoringVersions: { previous: 4, current: 5 },
    scoringModelChanged: true,
    engineChanged: true,
    previous: { engineVersion: '8.0.1' } as StoredComparison['previous'],
    current: { engineVersion: '9.0.0' } as StoredComparison['current'],
  };
  const note = (comparison: typeof base) => renderToStaticMarkup(createElement(ScoringModelNote, { comparison }));

  it('says plainly that the audits used different models, naming both', () => {
    const html = note(base);
    expect(html).toContain('role="note"');
    expect(html).toContain('Different scoring models');
    // In the label style, which is upper case: the docs quote it as drawn
    expect(html).toContain('<span class="label">Model 4 → 5 · engine 8.0.1 → 9.0.0</span>');
    expect(html).toContain('scored by model 4, this one by model 5');
    // Drawn as a warning state: the half-filled shape beside its word
    expect(html).toContain('var(--color-warn)');
  });

  it('says nothing when both audits used one model', () => {
    expect(note({ ...base, scoringVersions: { previous: 5, current: 5 }, scoringModelChanged: false })).toBe('');
  });

  it('does not guess the model of an audit that recorded none', () => {
    const html = note({ ...base, scoringVersions: { previous: null, current: 5 }, engineChanged: false });
    expect(html).toContain('Model not recorded → 5');
    expect(html).not.toContain('engine');
    expect(scoringModelSentence(null, 5)).toContain('does not record which scoring model scored it');
    expect(scoringModelSentence(4, null)).toContain('this one does not record which model scored it');
  });

  it('mutes a delta across a model change, so it reads neither better nor worse', () => {
    const muted = renderToStaticMarkup(createElement(Delta, { value: 12, muted: true }));
    expect(muted).toContain('var(--color-text-muted)');
    expect(muted).not.toContain('var(--color-pass)');

    const plain = renderToStaticMarkup(createElement(Delta, { value: 12 }));
    expect(plain).toContain('var(--color-pass)');
  });
});

describe('History site menu', () => {
  const site = (over: Partial<DomainSummary>) =>
    siteMenuHint({
      latest: { overallScore: 84 } as DomainSummary['latest'],
      scoreDelta: null,
      scoringVersions: null,
      scoringModelChanged: false,
      ...over,
    });

  it('shows the latest score and its change when both audits used one model', () => {
    expect(site({ scoreDelta: 4, scoringVersions: { previous: 5, current: 5 } })).toBe('84 ▲4');
    expect(site({ scoreDelta: -3, scoringVersions: { previous: 5, current: 5 } })).toBe('84 ▼3');
    expect(site({ scoreDelta: 0, scoringVersions: { previous: 5, current: 5 } })).toBe('84');
    expect(site({})).toBe('84');
  });

  it('says the model changed instead of a rise or a fall across a change of model', () => {
    const across = site({ scoreDelta: 13, scoringVersions: { previous: 4, current: 5 }, scoringModelChanged: true });
    expect(across).toBe('84 · scoring model changed');
    expect(across).not.toMatch(/[▲▼]/);

    const legacy = site({ scoreDelta: -3, scoringVersions: { previous: null, current: 4 }, scoringModelChanged: true });
    expect(legacy).toBe('84 · scoring model changed');
  });
});
