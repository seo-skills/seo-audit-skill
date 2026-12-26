import { afterEach, describe, expect, it, vi } from 'vitest';
import { judge, page } from '../rules/images/test-page.js';
import type { StoredAuditResult } from '../types.js';
import { imageNames } from './image-names.js';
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
