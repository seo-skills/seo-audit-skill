/**
 * A tag written in <head> after something closed it early is parsed into
 * <body>. htmlval-invalid-head carries the penalty for that break; the rules
 * that judge where an element sits read the source, so they do not charge
 * the same mistake again. A tag written in <body> is still theirs to fail.
 */
import { describe, it, expect } from 'vitest';
import { invalidHeadRule } from './invalid-head.js';
import { canonicalOutsideHeadRule } from '../core/canonical-outside-head.js';
import { metaInBodyRule } from '../content/meta-in-body.js';
import { createTestContext } from '../../testing/test-context.js';
import type { RuleResult } from '../../types.js';

async function judge(html: string): Promise<Record<string, RuleResult>> {
  const context = createTestContext(html);
  return {
    invalidHead: await invalidHeadRule.run(context),
    outsideHead: await canonicalOutsideHeadRule.run(context),
    metaInBody: await metaInBodyRule.run(context),
  };
}

const CANONICAL = '<link rel="canonical" href="https://example.com/">';
const DESCRIPTION = '<meta name="description" content="About the page">';
const ROBOTS = '<meta name="robots" content="noindex">';

describe('a canonical written in <head> after a head break', () => {
  it('fails htmlval-invalid-head only; the position rules pass with a note', async () => {
    const { invalidHead, outsideHead, metaInBody } = await judge(
      `<html><head><title>T</title><img src="/pixel.gif">${CANONICAL}</head><body><p>Text</p></body></html>`
    );
    expect(invalidHead.status).toBe('fail');
    expect(outsideHead.status).toBe('pass');
    expect(outsideHead.details?.afterHeadBreak).toMatch(/after <img> on line 1 .*htmlval-invalid-head/);
    expect(metaInBody.status).toBe('pass');
  });
});

describe('a canonical written in <body>', () => {
  it('fails core-canonical-outside-head only', async () => {
    const { invalidHead, outsideHead, metaInBody } = await judge(
      `<html><head><title>T</title></head><body><p>Text</p>${CANONICAL}</body></html>`
    );
    expect(invalidHead.status).toBe('pass');
    expect(outsideHead.status).toBe('fail');
    expect(outsideHead.details?.hrefs).toEqual(['https://example.com/']);
    expect(metaInBody.status).toBe('pass');
  });

  it('is still failed when another canonical was moved by a break, and only that one is listed', async () => {
    const { outsideHead } = await judge(
      `<html><head><title>T</title><div></div><link rel="canonical" href="https://example.com/a"></head>` +
        `<body><link rel="canonical" href="https://example.com/b"></body></html>`
    );
    expect(outsideHead.status).toBe('fail');
    expect(outsideHead.details?.hrefs).toEqual(['https://example.com/b']);
    expect(outsideHead.details?.afterHeadBreak).toBeDefined();
  });
});

describe('a robots meta tag', () => {
  it('written in <head> after a break is judged by htmlval-invalid-head only, which warns', async () => {
    const { invalidHead, metaInBody, outsideHead } = await judge(
      `<html><head><title>T</title><div>Banner</div>${ROBOTS}</head><body><p>Text</p></body></html>`
    );
    // Google reads robots meta tags in <body> too, so the break only warns
    expect(invalidHead.status).toBe('warn');
    expect(invalidHead.details?.robotsAfterBreak).toBeDefined();
    expect(metaInBody.status).toBe('pass');
    expect(metaInBody.details?.afterHeadBreak).toMatch(/1 element written in <head> after <div>/);
    expect(outsideHead.status).toBe('pass');
  });

  it('written in <body> fails content-meta-in-body only', async () => {
    const { invalidHead, metaInBody } = await judge(
      `<html><head><title>T</title></head><body><p>Text</p>${DESCRIPTION}</body></html>`
    );
    expect(invalidHead.status).toBe('pass');
    expect(metaInBody.status).toBe('fail');
    expect((metaInBody.details?.issues as Array<{ tag: string }>).map((issue) => issue.tag)).toEqual([
      '<meta name="description">',
    ]);
  });
});

describe('content-meta-in-body with a break and body tags together', () => {
  it('counts only the tags written in <body>', async () => {
    const { metaInBody } = await judge(
      `<html><head><title>T</title><span>x</span><meta name="description" content="Head"></head>` +
        `<body><meta name="keywords" content="Body"><svg><title>Logo</title></svg></body></html>`
    );
    expect(metaInBody.status).toBe('fail');
    expect((metaInBody.details?.issues as Array<{ tag: string }>).map((issue) => issue.tag)).toEqual([
      '<meta name="keywords">',
    ]);
  });
});
