/** The report of an interrupted crawl says beside the score what did not run, and lists it */
import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import type { AuditResult } from '../../src/types.js';
import { DidNotRun } from './ReportNotes.js';
import { ScorePanel } from './ScorePanel.js';

const RESULT: AuditResult = { url: 'https://example.com/', overallScore: 93, categoryResults: [], timestamp: '2026-12-29T00:00:00Z', crawledPages: 90 };
const STOPPED: AuditResult = { ...RESULT, interrupted: { pages: 90, rulesAsked: 418, skippedRules: ['links-external-valid', 'crawl-sitemap-domain'] } };
const NAMES = { 'links-external-valid': { name: 'External Links Valid' } };

const list = (result: AuditResult) => renderToStaticMarkup(createElement(DidNotRun, { result, names: NAMES }));
const panel = (result: AuditResult) => {
  const props = { result, auditId: 'a', missing: 7, scored: 200, notMeasured: 0, advisory: 0, comparison: null, completion: '', more: null, coverageBelow: false, hint: null, fixes: [], onReveal: () => {}, onShowAdvisory: () => {} } satisfies ComponentProps<typeof ScorePanel>;
  return renderToStaticMarkup(createElement(MemoryRouter, null, createElement(ScorePanel, props)));
};

describe('an interrupted crawl in the app', () => {
  it('keeps its score, with what did not run beside it', () => {
    expect(panel(STOPPED)).toContain('93');
    expect(panel(STOPPED)).toContain('Interrupted');
    expect(panel(STOPPED)).toContain('2 of 418 checks did not run (broken links, sitemap)');
    expect(panel(RESULT)).not.toMatch(/Interrupted|did not run/);
  });

  it('lists the checks by name, or by id when the build does not know them', () => {
    expect(list(STOPPED)).toContain('External Links Valid');
    expect(list(STOPPED)).toContain('crawl-sitemap-domain');
    expect(list(RESULT)).toBe('');
  });
});
