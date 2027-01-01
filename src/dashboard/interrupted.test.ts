/**
 * An interrupted crawl has a score of part of a site. Every output says so
 * beside the score, names the checks that did not run, and none says "passed".
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import '../rules/loader.js';
import type { AuditsDatabase } from '../storage/audits-db/index.js';
import { saveLinkedAudit, tempDatabase } from '../storage/audits-db/test-fixtures.js';
import { renderHtmlReport, renderLlmReport, renderMarkdownReport, renderTerminalReport } from '../reporters/index.js';
import { summaryDocument } from './audit-json.js';
import { TODAYS_LIST, checksNotRun, interruptedLine } from '../reporters/interrupted.js';
import { SITE_RULES } from '../audit/site-rules.js';
import { getAllRules } from '../rules/registry.js';
import { notMeasuredGroups } from '../reporters/not-measured.js';
import type { StoredAuditResult } from '../types.js';
import { getAuditDetail } from './queries.js';

let db: AuditsDatabase;
let cleanup: () => void;
let completed: StoredAuditResult;
let stopped: StoredAuditResult;
let ran: string[];

const read = (auditId: string) => getAuditDetail(db, auditId)!.result;
const interrupt = (auditId: string, run?: object) =>
  db.getDb().prepare("UPDATE audits SET status = 'interrupted', run_json = COALESCE(?, run_json) WHERE audit_id = ?").run(run ? JSON.stringify(run) : null, auditId);

beforeAll(() => {
  ({ db, cleanup } = tempDatabase());
  const auditId = saveLinkedAudit(db, 'https://example.com/');
  completed = read(auditId);
  ran = [...new Set(completed.categoryResults.flatMap((category) => category.results.map((rule) => rule.ruleId)))];
  interrupt(auditId, { ruleIds: getAllRules().map((rule) => rule.id) });
  stopped = read(auditId);
});
afterAll(() => cleanup());

function terminal(result: StoredAuditResult): string {
  const lines: string[] = [];
  const spy = vi.spyOn(console, 'log').mockImplementation((...args) => void lines.push(args.join(' ')));
  try {
    renderTerminalReport(result);
  } finally {
    spy.mockRestore();
  }
  return lines.join('\n').replace(/\u001b\[[0-9;]*m/g, '');
}

const OUTPUTS: Record<string, (result: StoredAuditResult) => string> = {
  terminal,
  HTML: renderHtmlReport,
  Markdown: renderMarkdownReport,
  LLM: renderLlmReport,
};

describe('an interrupted crawl', () => {
  it('carries what it did not run, in the result the JSON report writes', () => {
    expect(completed).not.toHaveProperty('interrupted');
    const { interrupted } = stopped;
    expect(interrupted).toMatchObject({ pages: stopped.crawledPages, rulesAsked: getAllRules().length });
    expect(interrupted!.skippedRules).toContain('links-external-valid');
    expect(interrupted!.skippedRules.filter((id) => ran.includes(id))).toEqual([]);
    expect(interrupted!.skippedRules).toHaveLength(getAllRules().filter((rule) => !ran.includes(rule.id)).length);
    expect(stopped.overallScore).toBe(completed.overallScore);
  });

  it('counts only the rules the run was asked for', () => {
    const auditId = saveLinkedAudit(db, 'https://part.example.com/');
    interrupt(auditId, { categories: ['crawl'], disableRules: ['crawl-sitemap-*'] });
    const { interrupted } = read(auditId);
    expect(interrupted!.rulesAsked).toBeNull();
    expect(interrupted!.skippedRules.length).toBeGreaterThan(0);
    expect(interrupted!.skippedRules.filter((id) => !id.startsWith('crawl-') || id.startsWith('crawl-sitemap-'))).toEqual([]);
  });

  it('counts the rules there were then, whatever rules there are now', () => {
    const auditId = saveLinkedAudit(db, 'https://then.example.com/');
    interrupt(auditId, { ruleIds: [...ran, 'links-external-valid', 'a-rule-of-then'] });
    expect(read(auditId).interrupted).toMatchObject({ rulesAsked: ran.length + 2, skippedRules: ['a-rule-of-then', 'links-external-valid'] });
    // Beside the settings, and none of them
    expect(getAuditDetail(db, auditId)!.audit.run).not.toHaveProperty('ruleIds');
  });

  it('says in the JSON, before the list, that it is today\'s; and nothing when the rules are recorded', () => {
    const auditId = saveLinkedAudit(db, 'https://json.example.com/');
    interrupt(auditId);
    const { interrupted } = summaryDocument(getAuditDetail(db, auditId)!).result;
    expect(interrupted).toMatchObject({ rulesAsked: null, rulesRan: ran.length, skippedRulesNote: TODAYS_LIST });
    const keys = Object.keys(interrupted!);
    expect(keys.indexOf('skippedRulesNote')).toBe(keys.indexOf('skippedRules') - 1);
    expect(stopped.interrupted).not.toHaveProperty('skippedRulesNote');
    expect(stopped.interrupted!.rulesRan).toBe(ran.length);
  });

  it.each(Object.keys(OUTPUTS))('%s gives no number when the audit did not record its rules', (name) => {
    const auditId = saveLinkedAudit(db, `https://${name.toLowerCase()}.example.com/`);
    interrupt(auditId);
    const result = read(auditId);
    const { rulesAsked, skippedRules } = result.interrupted!;
    expect(rulesAsked).toBeNull();
    // A rule that reads its page alone would have run: that version did not have it
    expect(skippedRules.length).toBeGreaterThan(0);
    expect(skippedRules.filter((id) => !SITE_RULES.has(id))).toEqual([]);
    const text = OUTPUTS[name](result);
    expect(text).toContain('the checks that need the whole site did not');
    expect(text).toContain('how many is not recorded');
    // Beside the list, which would else be counted
    const note = text.indexOf('did not record which checks it was asked for');
    expect(note).toBeGreaterThan(-1);
    expect(note).toBeLessThan(text.lastIndexOf(skippedRules[0]!));
    expect(text).toContain(`${ran.length} checks ran`);
    expect(text).not.toMatch(new RegExp(`\\b(?:${getAllRules().length}|${skippedRules.length}) (?:checks|did not run)|DID NOT RUN \\(\\d`));
  });

  it.each(Object.keys(OUTPUTS))('%s says it before the findings, lists the checks, and never says "passed"', (name) => {
    const text = OUTPUTS[name](stopped);
    const said = text.indexOf(interruptedLine(stopped)!);
    expect(said).toBeGreaterThan(-1);
    const score = { terminal: 'Category Breakdown', HTML: 'class="score-facts"', Markdown: '## Category Breakdown', LLM: '<categories>' }[name]!;
    expect(said).toBeLessThan(text.indexOf(score));
    for (const ruleId of stopped.interrupted!.skippedRules) expect(text).toContain(ruleId);
    expect(text).not.toMatch(/audit passed/i);
    expect(text).toContain(String(stopped.overallScore));
  });

  it.each(Object.keys(OUTPUTS))('%s of a completed audit says nothing of it', (name) => {
    expect(OUTPUTS[name](completed)).not.toMatch(/interrupted after|did not run|partial\b/i);
  });

  it('says for how many pages a check waits, and not that it did not apply there', () => {
    const auditId = saveLinkedAudit(db, 'https://waits.example.com/');
    interrupt(auditId, { ruleIds: ran });
    const pages = 22;
    db.getDb().prepare('UPDATE audits SET pages_audited = ? WHERE audit_id = ?').run(pages, auditId);
    // The crawl was stopped when one page had its answer, and that page needs no contact page
    db.getDb()
      .prepare("UPDATE audit_rules SET rule_id = 'eeat-contact-page', pass_pages = 0, warn_pages = 0, fail_pages = 0, not_measured_pages = 1 WHERE rule_id = (SELECT MAX(rule_id) FROM audit_rules) AND audit_id = (SELECT id FROM audits WHERE audit_id = ?)")
      .run(auditId);
    const result = read(auditId);
    expect(result.interrupted!.waitingRules).toEqual([{ ruleId: 'eeat-contact-page', pages: pages - 1 }]);
    for (const [name, render] of Object.entries(OUTPUTS)) {
      const text = render(result);
      expect(text, name).toContain(`no answer for ${pages - 1} of ${pages} pages`);
      expect(text, name).toContain('finish the crawl with --resume');
    }
    const group = notMeasuredGroups(result).find(({ checks }) => checks.some(({ ruleId }) => ruleId === 'eeat-contact-page'));
    expect(group).toMatchObject({ reason: 'waiting', label: 'waits for the end of the crawl' });
    expect(stopped.interrupted).not.toHaveProperty('waitingRules');
  });

  it('names what readers ask about first, and says when there is more', () => {
    const said = (skippedRules: string[]) => checksNotRun({ pages: 1, rulesAsked: 418, skippedRules });
    expect(said(['links-broken-internal', 'crawl-sitemap-domain'])).toBe('2 of 418 checks did not run (broken links, sitemap)');
    expect(said(['images-broken', 'schema-entity-split'])).toBe('2 of 418 checks did not run (broken images and others)');
    expect(said(['schema-entity-split'])).toBe('1 of 418 checks did not run');
    expect(said([])).toBe('the score covers those pages, not the whole site');
  });
});
