import { afterEach, describe, expect, it, vi } from 'vitest';
import { judge, page } from '../rules/images/test-page.js';
import type { AuditResult, RuleResult, StoredAuditResult } from '../types.js';
import { normalizeMessage } from './findings.js';
import { getFixSuggestion } from './fix-suggestions.js';
import { renderHtmlReport } from './html-reporter.js';
import { imageAdvice, imageNames } from './image-names.js';
import { renderJsonReport } from './json.js';
import { renderLlmReport } from './llm-reporter.js';
import { renderMarkdownReport } from './markdown-reporter.js';
import { renderTerminalReport } from './terminal.js';

afterEach(() => vi.restoreAllMocks());

const next = '/_next/image?url=https%3A%2F%2Fcms.ikas.com%2Fuploads%2Farrow-corner-black.svg&amp;w=48&amp;q=75';

describe('the images a finding names in the terminal', () => {
  it('are the files themselves, with what the rule read', async () => {
    expect(imageNames(await judge('images-alt-quality', page(`<img src="${next}" alt="arrow"><img src="${next}" alt="arrow">`)))).toEqual([
      'https://cms.ikas.com/uploads/arrow-corner-black.svg (alt="arrow", 2 times)',
    ]);
    const heavy = page('<img src="/s.jpg" srcset="/l.jpg 1x, /l.jpg 2x" alt="A">', { '/l.jpg': 300 * 1024 });
    expect(imageNames(await judge('images-size', heavy))).toEqual(['https://example.com/l.jpg (300 KB, loaded for https://example.com/s.jpg)']);
    expect(imageNames(await judge('images-broken', page('<img src="/x.jpg" alt="A">', { '/x.jpg': { status: 404 } })))).toEqual(['https://example.com/x.jpg (HTTP 404)']);
    expect(imageNames({ ruleId: 'links-broken', details: { images: [{ src: '/a.jpg' }] } })).toEqual([]);
  });

  it('are listed under the finding, five of them, once for all its pages', async () => {
    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((line = '') => void lines.push(String(line).replace(/\u001b\[[0-9;]*m/g, '')));
    const figures = (names: string[]) => names.map((name) => `<figure><img src="/${name}.jpg" alt="A"></figure>`).join('');
    const results = await Promise.all(
      [['a', 'b', 'c'], ['a', 'd', 'e'], ['f', 'g', 'a']].map(async (names, i) => {
        const result = await judge('images-figure-captions', page(figures(names)));
        return { ...result, details: { ...result.details, pageUrl: `https://example.com/${i}` } };
      })
    );
    renderTerminalReport({
      url: 'https://example.com/',
      overallScore: 80,
      crawledPages: 3,
      timestamp: '2026-12-27T00:00:00.000Z',
      categoryResults: [{ categoryId: 'images', score: 50, passCount: 0, warnCount: 3, failCount: 0, results }],
    } as unknown as StoredAuditResult);
    const at = lines.indexOf('      Images:');
    expect(lines.filter((line) => line === '      Images:')).toHaveLength(1);
    expect(lines.slice(at + 1, at + 7)).toEqual([...['a', 'b', 'c', 'd', 'e'].map((name) => `        https://example.com/${name}.jpg`), '        ... +2 more']);
  });
});

describe('names and advice for an image finding, in every report', () => {
  const ICON = 'https://example.com/arrow.svg (alt="arrow right")';
  const other = { ruleId: 'core-title-length', status: 'warn', score: 50, weight: 5, message: 'Title is too long', details: { images: [{ src: '/a.jpg' }] } } as unknown as RuleResult;

  async function report(): Promise<{ stored: StoredAuditResult; advice: string }> {
    const alt = await judge('images-alt-quality', page('<a href="/b"><img src="/arrow.svg" alt="arrow right"></a>'));
    const results = [alt, other].map((result) => ({ ...result, details: { ...result.details, pageUrl: 'https://example.com/' } }));
    const category = (categoryId: string, result: RuleResult) => ({ categoryId, score: 50, passCount: 0, warnCount: 1, failCount: 0, results: [result] });
    const stored = {
      url: 'https://example.com/',
      overallScore: 80,
      crawledPages: 1,
      timestamp: '2026-12-27T00:00:00.000Z',
      categoryResults: [category('images', results[0]!), category('core', results[1]!)],
    } as unknown as StoredAuditResult;
    return { stored, advice: imageAdvice(alt)! };
  }

  function consoleText(stored: StoredAuditResult): string {
    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((line = '') => void lines.push(String(line).replace(/\u001b\[[0-9;]*m/g, '')));
    renderTerminalReport(stored);
    return lines.join('\n');
  }
  /** Without the characters each format escapes its own way */
  const plain = (text: string) => text.replace(/&quot;|&#34;|\\"/g, '"').replace(/&#39;/g, "'").replace(/\\(?=[^\w\s])/g, '');

  it.each([
    ['console', consoleText],
    ['Markdown', renderMarkdownReport],
    ['HTML', renderHtmlReport],
    ['LLM', (stored: StoredAuditResult) => renderLlmReport(stored)],
  ] as const)('%s', async (_, render) => {
    const { stored, advice } = await report();
    const text = plain(render(stored));
    expect(advice).toContain('gets an empty alt (alt="")');
    expect(text).toContain(ICON);
    expect(text).toContain(advice);
  });

  it('JSON, as fields', async () => {
    const { stored, advice } = await report();
    const text = JSON.stringify(JSON.parse(renderJsonReport(stored as AuditResult)));
    expect(text).toContain('"src":"https://example.com/arrow.svg","alt":"arrow right"');
    expect(text).toContain(JSON.stringify(advice));
  });

  it('adds nothing to a finding of another rule', async () => {
    const { stored } = await report();
    const alone = { ...stored, categoryResults: stored.categoryResults.slice(1) };
    expect(imageAdvice(other)).toBeNull();
    expect(consoleText(alone)).not.toMatch(/How to fix|Images:/);
    expect(renderMarkdownReport(alone)).not.toMatch(/How to fix|\*\*Images:/);
    expect(renderLlmReport(alone)).not.toContain('<images');
    expect(plain(renderLlmReport(alone)).replace(/&apos;/g, "'")).toContain(getFixSuggestion('core-title-length'));
  });

  it('falls back to the general advice, and gives none for a check that took no reading', () => {
    expect(imageAdvice({ ruleId: 'images-broken', status: 'fail', weight: 5, details: {} })).toBe(getFixSuggestion('images-broken'));
    expect(imageAdvice({ ruleId: 'images-broken', status: 'warn', weight: 0, reason: 'could-not-verify', details: {} })).toBeNull();
  });

  it('groups a finding that names its one file across pages', () => {
    const found = (name: string) => normalizeMessage(`Found 1 image file(s) with non-descriptive filenames (50.0%): “${name}”`);
    expect(found('2.jpg')).toBe(found('Adsız tasarım (3).png'));
    expect(normalizeMessage('Missing "H1"')).not.toBe(normalizeMessage('Missing "H2"'));
  });
});
