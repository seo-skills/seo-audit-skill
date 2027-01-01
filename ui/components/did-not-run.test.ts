/** The report of an interrupted crawl says beside the score what did not run, and lists it */
import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import type { AuditResult } from '../../src/types.js';
import { TODAYS_LIST } from '../../src/reporters/interrupted.js';
import { DidNotRun, DidNotRunList, WaitingChecks, WaitingList } from './ReportNotes.js';
import { ScorePanel } from './ScorePanel.js';

const RESULT: AuditResult = { url: 'https://example.com/', overallScore: 93, categoryResults: [], timestamp: '2026-12-29T00:00:00Z', crawledPages: 90 };
const STOPPED: AuditResult = { ...RESULT, interrupted: { pages: 90, rulesAsked: 418, skippedRules: ['links-external-valid', 'crawl-sitemap-domain'] } };
const OLD: AuditResult = { ...STOPPED, interrupted: { ...STOPPED.interrupted!, rulesAsked: null, skippedRulesNote: TODAYS_LIST } };
const NAMES = { 'links-external-valid': { name: 'External Links Valid' } };

const list = (result: AuditResult) => renderToStaticMarkup(createElement(DidNotRunList, { result, names: NAMES }));
const panel = (result: AuditResult) => {
  const props = { result, auditId: 'a', missing: 7, crawl: true, comparison: null, changes: null, history: null, fixes: [] } satisfies ComponentProps<typeof ScorePanel>;
  return renderToStaticMarkup(createElement(MemoryRouter, null, createElement(ScorePanel, props)));
};

describe('an interrupted crawl in the app', () => {
  it('keeps its score, with what did not run beside it', () => {
    expect(panel(STOPPED)).toContain('93');
    expect(panel(STOPPED)).toContain('Interrupted');
    expect(panel(STOPPED)).toContain('2 of 418 checks did not run (broken links, sitemap)');
    expect(panel(RESULT)).not.toMatch(/Interrupted|did not run/);
  });

  it('gives no number of checks that an older audit did not record', () => {
    const row = (result: AuditResult) => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(DidNotRun, { result, names: NAMES })));
    expect(row(STOPPED)).toContain('interrupted before 2 checks');
    expect(list(STOPPED)).toContain('before these 2 checks, which need the whole site.');
    expect(row(OLD)).toContain('interrupted before the checks that need the whole site');
    expect(list(OLD)).toContain('so how many it skipped is not known');
    for (const said of [row(OLD), list(OLD)]) expect(said.replace(/<[^>]*>|&#x27;/g, ' ')).not.toMatch(/\d/);
    expect(list(OLD)).toContain('External Links Valid');
    expect(row(RESULT)).toBe('');
    expect(panel(OLD)).toContain('>The checks that need the whole site did not run (broken links, sitemap); how many is not recorded.<');
  });

  it('names the checks that wait for the rest of the crawl, with their pages', () => {
    const row = (result: AuditResult) => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(WaitingChecks, { result, names: NAMES })));
    const waits: AuditResult = { ...RESULT, interrupted: { ...STOPPED.interrupted!, waitingRules: [{ ruleId: 'eeat-contact-page', pages: 20 }] } };
    expect(row(waits)).toContain('1 check has no answer for some pages yet');
    expect(renderToStaticMarkup(createElement(WaitingList, { result: waits, names: { 'eeat-contact-page': { name: 'Contact Page' } } }))).toContain('Contact Page: no answer for 20 of 90 pages');
    expect(row(STOPPED)).toBe('');
  });

  it('names the button where there is one, and the command where there is none', () => {
    const waits: AuditResult = { ...RESULT, interrupted: { ...STOPPED.interrupted!, waitingRules: [{ ruleId: 'eeat-contact-page', pages: 20 }] } };
    const note = (resumable: boolean) => renderToStaticMarkup(createElement(WaitingList, { result: waits, names: NAMES, resumable }));
    expect(note(true)).toContain('no answer for those pages yet; press Resume at the top of this report to get it.');
    expect(note(true)).not.toContain('--resume');
    expect(note(false)).toContain('finish the crawl with --resume to get it.');
  });

  it('lists the checks by name, or by id when the build does not know them', () => {
    expect(list(STOPPED)).toContain('External Links Valid');
    expect(list(STOPPED)).toContain('crawl-sitemap-domain');
  });
});
