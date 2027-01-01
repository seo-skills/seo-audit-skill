/** One crawl whose checks give advice of their own: every report, `get_findings` and the dashboard say the same to do about it */
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import '../../src/rules/loader.js';
import { getPageFindings } from '../../src/dashboard/page-findings.js';
import { getAuditDetail } from '../../src/dashboard/queries.js';
import type { RuleSummary } from '../../electron/shared/ipc-types.js';
import { storedFindings } from '../../src/mcp/stored-findings.js';
import { fixFirst } from '../../src/reporters/fix-first.js';
import { FIX_SUGGESTIONS } from '../../src/reporters/fix-suggestions.js';
import { renderHtmlReport } from '../../src/reporters/html-reporter.js';
import { renderLlmReport } from '../../src/reporters/llm-reporter.js';
import { renderMarkdownReport } from '../../src/reporters/markdown-reporter.js';
import { pageReport, renderPageLlm, renderPageMarkdown, renderPageTerminal } from '../../src/reporters/page-report.js';
import { renderTerminalReport } from '../../src/reporters/terminal.js';
import { makeAuditResult, tempDatabase } from '../../src/storage/audits-db/test-fixtures.js';
import { saveAuditToDatabase } from '../../src/storage/save-audit.js';
import type { AuditResult } from '../../src/types.js';
import { brief } from '../components/CopyBrief.js';
import { RuleCard } from '../components/RuleCard.js';
import { fixOf } from './fixes.js';

const SITE = 'https://shop.test/';
const RULE = 'crawl-hreflang-reciprocity';
const GENERAL = FIX_SUGGESTIONS[RULE]!;
const moved = (path: string) => `Correct the annotation on this page: ${SITE}de/${path} redirects to ${SITE}de, so give de the current address of the translation, or remove the tag when there is none.`;
const RETURN = 'Add reciprocal hreflang annotations on the target pages pointing back at this URL.';

const { db, cleanup } = tempDatabase();
afterAll(cleanup);
afterEach(() => vi.restoreAllMocks());

/** Without the characters each format escapes its own way, and the marks around site text */
const plain = (text: string) =>
  text
    .replace(/<\/?untrusted-[0-9a-f]+>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;|&#34;/g, '"').replace(/&#39;|&apos;|&#x27;/g, "'").replace(/&amp;/g, '&')
    .replace(/\\(?=[^\w\s])/g, '');
const terminal = (result: AuditResult): string => {
  const lines: string[] = [];
  vi.spyOn(console, 'log').mockImplementation((line = '') => void lines.push(String(line).replace(/\u001b\[[0-9;]*m/g, '')));
  renderTerminalReport(result);
  vi.restoreAllMocks();
  return lines.join('\n');
};

/** @param advice - What the check says on each page, in crawl order */
const crawl = (...advice: string[]) => crawlBy(undefined, ...advice);

/** @param version - The version that stored the audit, where it is not this one */
function crawlBy(version: string | null | undefined, ...advice: string[]) {
  const live = makeAuditResult(SITE, {
    crawl: { [RULE]: advice.map((recommendation, i) => ({ pageUrl: `${SITE}p${i}`, status: 'warn' as const, message: 'A target does not annotate this page in return', details: { hreflangCount: 2, recommendation } })) },
  });
  const id = saveAuditToDatabase(live, { db }).auditId;
  if (version !== undefined) db.getDb().prepare('UPDATE audits SET engine_version = ? WHERE audit_id = ?').run(version, id);
  const detail = getAuditDetail(db, id)!;
  const rule = detail.result.categoryResults[0]!.results[0] as RuleSummary;
  const fix = fixOf('crawl', rule, detail.ruleMetadata[RULE])!;
  const card = (one: object) => plain(renderToStaticMarkup(createElement(MemoryRouter, null, createElement(RuleCard, { rule: one as RuleSummary, metadata: detail.ruleMetadata[RULE]! }))));
  const stored = detail.result as AuditResult;
  const reports = Object.fromEntries(
    [['live', live], ['stored', stored]].flatMap(([of, result]) => [
      [`${of} terminal`, terminal(result as AuditResult)],
      [`${of} Markdown`, plain(renderMarkdownReport(result as AuditResult))],
      [`${of} HTML`, plain(renderHtmlReport(result as AuditResult))],
      [`${of} LLM`, plain(renderLlmReport(result as AuditResult))],
      [`${of} fixFirst`, fixFirst(result as AuditResult).fixes[0]!.fix],
    ])
  ) as Record<string, string>;
  const page = (url: string) => {
    const findings = getPageFindings(db, detail, url)!;
    const report = pageReport(detail, findings);
    return {
      json: report.findings[0]!.fix,
      Markdown: plain(renderPageMarkdown(report, findings)),
      LLM: plain(renderPageLlm(report, findings)),
      terminal: renderPageTerminal(report, findings),
      MCP: storedFindings(db, detail, { url })!.findings[0]!.fix!,
      card: card(findings.findings[0]!),
    };
  };
  return { detail, rule, fix, page, whole: { ...reports, MCP: storedFindings(db, detail, {})!.findings[0]!.fix!, dashboard: fix.howTo, brief: brief(fix, SITE), card: card(rule) } as Record<string, string> };
}

const times = (text: string, part: string): number => text.split(part).length - 1;

describe('a check that says what to do on these very pages', () => {
  it('is quoted by every surface, once, and without the general text beside it', () => {
    const own = moved('a');
    const { whole, page, fix } = crawl(own, own);
    for (const [where, text] of Object.entries(whole)) {
      expect(text, where).toContain(own);
      expect(text, where).not.toContain(GENERAL);
    }
    for (const [where, text] of Object.entries(page(`${SITE}p1`))) {
      expect(times(text!, own), where).toBe(1);
      expect(text, where).not.toContain(GENERAL);
    }
    for (const where of ['live Markdown', 'stored Markdown', 'live LLM', 'stored LLM']) expect(whole[where], where).not.toMatch(/recommendation[=:]/);
    // The list of what to fix first, and the finding
    for (const where of ['live Markdown', 'stored Markdown', 'live LLM', 'stored LLM']) expect(times(whole[where]!, own), where).toBe(2);
    for (const where of ['live terminal', 'stored terminal', 'live HTML', 'stored HTML', 'card']) expect(times(whole[where]!, own), where).toBe(1);
    // The name of the issue has no address in it
    expect(fix.headline).toBe('Correct the hreflang annotation on this page');
  });

  it('is not quoted for other pages where only the address in it differs: they share a text without one', () => {
    const { whole, page, rule } = crawl(moved('a'), moved('b'));
    expect(rule.adviceDiffers).toBe('address');
    for (const [where, text] of Object.entries(whole)) {
      expect(text, where).toContain('Correct the hreflang annotation on this page');
      expect(text, where).toMatch(/give each language the address its own translation has now/i);
      for (const path of ['a', 'b']) expect(text, where).not.toContain(moved(path));
      expect(text, where).not.toContain(GENERAL);
    }
    for (const [i, path] of ['a', 'b'].entries()) for (const [where, text] of Object.entries(page(`${SITE}p${i}`))) expect(text, where).toContain(moved(path));
  });

  it('gives way to the general text where the pages need different things, and is said on each page', () => {
    const { whole, page, rule, fix } = crawl(moved('a'), RETURN);
    expect(rule.adviceDiffers).toBe('kind');
    expect(whole['live LLM']).not.toContain('recommendation=');
    for (const [where, text] of Object.entries(whole)) {
      if (['dashboard', 'brief'].includes(where)) continue;
      expect(text, where).toContain(GENERAL);
      for (const own of [moved('a'), RETURN]) expect(text, where).not.toContain(own);
    }
    expect(fix.howTo).toMatch(/^Make the hreflang annotations of a page and its translation name each other\. Where one names/);
    expect(page(`${SITE}p0`).MCP).toBe(moved('a'));
    expect(page(`${SITE}p1`).MCP).toBe(RETURN);
  });

  it('is left out where an older version stored it: its advice has been corrected since', () => {
    const old = 'Point every tag somewhere else, as version 9.0 said.';
    for (const version of ['9.0.0', '8.1.1', null]) {
      const { whole, page, rule } = crawlBy(version, old, old);
      expect(rule.adviceDiffers).toBe('older');
      const said = { ...whole, ...page(`${SITE}p1`) };
      for (const [where, text] of Object.entries(said)) {
        // Read from the run itself, not from the store
        if (where.startsWith('live ')) continue;
        // Cut into a headline and the rest by some, so by its last sentence
        expect(text, `${version} ${where}`).toContain('correct it or remove it instead of adding a tag back');
        // The details still hold what was stored
        if (!where.endsWith('LLM')) expect(text, `${version} ${where}`).not.toContain(old);
      }
    }
    for (const [where, text] of Object.entries(crawlBy('9.1.0', old, old).whole)) expect(text, where).toContain(old);
  });

  it('keeps the field in the JSON of the audit', () => {
    const { rule } = crawl(moved('a'), RETURN);
    expect(rule.details!['recommendation']).toBe(moved('a'));
  });
});

it('reads the advice of an audit stored before schema 10 the same way', () => {
  const raw = db.getDb();
  const seed = (id: string, ...advice: Array<string | null>) => seedBy('9.1.0', id, ...advice);
  const seedBy = (version: string | null, id: string, ...advice: Array<string | null>) => {
    raw.prepare("INSERT INTO audits (audit_id, domain, start_url, overall_score, status, engine_version, completed_at) VALUES (?, 'old.test', 'https://old.test/', 70, 'completed', ?, CURRENT_TIMESTAMP)").run(id, version);
    const audit = (raw.prepare('SELECT id FROM audits WHERE audit_id = ?').get(id) as { id: number }).id;
    const add = raw.prepare("INSERT INTO audit_results (audit_id, category_id, rule_id, rule_name, page_url, page_url_hash, status, score, message, details_json, weight) VALUES (?, 'crawl', ?, 'Reciprocity', ?, ?, 'warn', 50, 'm', ?, ?)");
    advice.forEach((recommendation, i) => add.run(audit, RULE, `https://old.test/${i}`, String(i), recommendation && JSON.stringify({ recommendation }), 6));
    // A page nobody measured has no say, whatever its details hold
    add.run(audit, RULE, 'https://old.test/x', 'x', JSON.stringify({ recommendation: 'Run the audit again with a render' }), 0);
    return db.getRuleSummaries(audit)[0]!.adviceDiffers;
  };
  expect(seed('2026-01-01-old001', moved('a'), moved('a'))).toBeUndefined();
  expect(seed('2026-01-01-old002', moved('a'), moved('b'))).toBe('address');
  expect(seed('2026-01-01-old003', moved('a'), null)).toBe('kind');
  expect(seedBy('9.0.0', '2026-01-01-old004', moved('a'), moved('a'))).toBe('older');
  expect(seedBy(null, '2026-01-01-old005', moved('a'), moved('a'))).toBe('older');
  expect(seedBy('9.0.0', '2026-01-01-old006', null)).toBeUndefined();
});
