/**
 * Markup the accessibility rules misread on live pages, shortened. Beside each
 * stands the nearest real problem, which must still be found.
 */
import { describe, it, expect } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import type { AuditRule } from '../../types.js';
import { ariaLabelsRule } from './aria-labels.js';
import { buttonNameRule } from './button-name.js';
import { identicalLinksPurposeRule } from './identical-links-purpose.js';
import { anchorTextRule } from '../links/anchor-text.js';

type Case = [what: string, rule: AuditRule, html: string, status: string, message?: RegExp, url?: string];

const check = (cases: Case[]) =>
  it.each(cases)('%s', async (_what, rule, html, status, message, url) => {
    const result = await rule.run(createTestContext(html, url ? { url } : {}));
    expect(result.status, result.message).toBe(status);
    if (message) expect(result.message).toMatch(message);
  });

/** A lazy image and the copy of it that stands in <noscript> */
const lazy = (alt: string, file: string) => `<img alt="${alt}" src="data:,"><noscript><img alt="${alt}" src="/${file}"></noscript>`;

describe('names without what <noscript> holds', () => {
  check([
    ['two badges with one name', identicalLinksPurposeRule, `<a href="https://a.test/r">4.8 / 5 ${lazy('badge', 'a.svg')}</a><a href="https://b.test/r">4.8 / 5 ${lazy('badge', 'b.svg')}</a>`, 'warn', /\(2 targets\)/],
    ['two badges named by their images', identicalLinksPurposeRule, `<a href="https://a.test/r">${lazy('Site A', 'a.svg')}</a><a href="https://b.test/r">${lazy('Site B', 'b.svg')}</a>`, 'pass'],
    ['a linked image without alt', ariaLabelsRule, `<a href="/story">${lazy('', 'story.jpg')}</a>`, 'warn', /^Found 1 /],
    ['a linked image with alt', ariaLabelsRule, `<a href="/story">${lazy('Our story', 'story.jpg')}</a>`, 'pass'],
    ['a button around an image without alt', buttonNameRule, `<button>${lazy('', 'x.svg')}</button>`, 'warn'],
  ]);

  it('reads the alt of a lazy image as its anchor text', async () => {
    const link = { href: 'https://example.com/story', text: '', isInternal: true, isNoFollow: false };
    const result = await anchorTextRule.run(createTestContext(`<a href="/story">${lazy('Our story', 's.jpg')}</a>`, { links: [link] }));
    expect(result.message).toBe('The 1 link has descriptive anchor text');
  });
});
