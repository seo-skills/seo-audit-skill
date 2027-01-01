/**
 * A capped score is explained wherever it is shown.
 *
 * A page that averages 94 across its categories and reports 20 overall looks
 * like an arithmetic bug unless the report says which condition held it down.
 * Every surface that prints the overall score must print the cap beside it.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import '../rules/loader.js';
import { renderTerminalReport } from './terminal.js';
import { escapeMarkdown, renderMarkdownReport } from './markdown-reporter.js';
import { renderLlmReport } from './llm-reporter.js';
import { renderHtmlReport } from './html-reporter.js';
import type { AuditResult } from '../types.js';

const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');

const REASON = 'A robots directive tells Google not to index this page & keeps it out of search';

const capped: AuditResult = {
  url: 'https://example.com/',
  overallScore: 20,
  scoreCap: {
    uncappedScore: 94,
    caps: [{ id: 'noindex', ceiling: 20, reason: REASON }],
  },
  categoryResults: [
    {
      categoryId: 'core',
      score: 94,
      passCount: 1,
      warnCount: 1,
      failCount: 0,
      notMeasuredCount: 0,
      results: [
        { ruleId: 'core-title-present', status: 'pass', score: 100, weight: 25, message: 'Title tag is present' },
        { ruleId: 'core-robots-meta', status: 'warn', score: 50, weight: 5, message: 'Restrictive indexing directives found: robots: "noindex"' },
      ],
    },
  ],
  timestamp: '2026-10-15T00:00:00.000Z',
  crawledPages: 1,
};

const uncapped: AuditResult = { ...capped, overallScore: 94, scoreCap: undefined };

function terminal(result: AuditResult): string {
  const lines: string[] = [];
  vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
    lines.push(args.join(' '));
  });
  renderTerminalReport(result);
  return lines.join('\n').replace(ANSI, '');
}

afterEach(() => vi.restoreAllMocks());

describe('a capped score', () => {
  it('is explained in the terminal, under the score', () => {
    const out = terminal(capped);
    expect(out).toContain('Health Score: 20/100');
    expect(out).toContain('Capped from 94');
    expect(out.indexOf(REASON)).toBeGreaterThan(out.indexOf('Health Score'));
  });

  it('is explained in Markdown', () => {
    const out = renderMarkdownReport(capped);
    expect(out).toContain('Capped from **94**');
    expect(out).toContain(`- ${escapeMarkdown(REASON)}`);
  });

  it('keeps a tag its reason names readable in Markdown, and as it is in the terminal', () => {
    const caps = [{ id: 'no-title', ceiling: 60, reason: 'The page has no <title>: nothing to show' }];
    const held: AuditResult = { ...capped, scoreCap: { uncappedScore: 94, caps } };
    for (const out of [renderMarkdownReport(held), renderMarkdownReport({ ...uncapped, waivedCaps: caps })]) {
      expect(out).toContain('- The page has no &lt;title&gt;: nothing to show');
      expect(out).not.toContain('<title>');
    }
    expect(terminal(held)).toContain('The page has no <title>: nothing to show');
  });

  it('is explained to a model, escaped', () => {
    const out = renderLlmReport(capped);
    expect(out).toContain('<score-cap uncapped="94">');
    expect(out).toContain('<cap id="noindex" ceiling="20">');
    expect(out).toContain('keeps it out of search');
    expect(out).not.toContain('page & keeps');
  });

  it('is explained in HTML, escaped', () => {
    const out = renderHtmlReport(capped);
    expect(out).toContain('Capped from 94');
    expect(out).toContain('page &amp; keeps');
  });
});

describe('what lifts a cap', () => {
  const FIX = 'Bring <b>the page</b> back, as on https://shop.test/a?b=1&c=2';
  const fixed: AuditResult = { ...capped, scoreCap: { uncappedScore: 94, caps: [{ id: 'empty-page', ceiling: 30, reason: REASON, fix: FIX }] } };

  it('is in every report beside the reason, and no markup of it runs', () => {
    expect(terminal(fixed)).toContain(`Fix: ${FIX}`);
    expect(renderMarkdownReport(fixed)).toContain(`- ${escapeMarkdown(REASON)} **How to fix:** Bring &lt;b&gt;the page&lt;/b&gt; back`);
    expect(renderHtmlReport(fixed)).toContain('<strong>How to fix:</strong> Bring &lt;b&gt;the page&lt;/b&gt; back');
    expect(renderLlmReport(fixed)).toMatch(/<fix>Bring &lt;b&gt;the page&lt;\/b&gt; back, as on <untrusted-(\w+)>https:\/\/shop\.test\/a\?b=1&amp;c=2<\/untrusted-\1><\/fix><\/cap>/);
  });

  it('is there for a cap that staging waives', () => {
    const waived: AuditResult = { ...uncapped, waivedCaps: fixed.scoreCap!.caps };
    for (const out of [terminal(waived), renderMarkdownReport(waived), renderHtmlReport(waived), renderLlmReport(waived)]) expect(out).toContain('back, as on');
  });

  it('is not made up where the cap has none', () => {
    expect(terminal(capped)).not.toContain('Fix: ');
    expect(renderLlmReport(capped)).toContain('keeps it out of search</cap>');
  });
});

describe('an uncapped score', () => {
  it('says nothing about caps on any surface', () => {
    expect(terminal(uncapped)).not.toContain('Capped from');
    expect(renderMarkdownReport(uncapped)).not.toContain('Capped from');
    expect(renderLlmReport(uncapped)).not.toContain('score-cap');
    expect(renderHtmlReport(uncapped)).not.toContain('Capped from');
  });

  it('says nothing about staging either', () => {
    expect(terminal(uncapped)).not.toContain('Waived for staging');
    expect(renderLlmReport(uncapped)).not.toContain('waived-caps');
  });
});

describe('a staging audit', () => {
  const LAUNCH = "A noindex directive keeps this page out of Google's index. Remove it at launch.";
  const staged: AuditResult = {
    ...uncapped,
    waivedCaps: [{ id: 'noindex', ceiling: 20, reason: LAUNCH }],
  };

  it('lists what it waived on every surface, as the launch checklist', () => {
    const out = terminal(staged);
    expect(out).toContain('Waived for staging, would cap the score in production:');
    expect(out).toContain(`${LAUNCH} (cap 20)`);
    expect(renderMarkdownReport(staged)).toContain(`- ${escapeMarkdown(LAUNCH)} (cap 20)`);
    expect(renderLlmReport(staged)).toContain('<waived-caps reason="staging">');
    expect(renderHtmlReport(staged)).toContain('Waived for staging');
  });

  it('does not present the waived cap as a capped score', () => {
    expect(terminal(staged)).toContain('Health Score: 94/100');
    expect(terminal(staged)).not.toContain('Capped from');
  });
});
