/** What the two rules on structure do not ask, and of which pages */
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import type { AuditContext } from '../../types.js';
import { contentStructureRule } from './content-structure.js';
import { semanticHtmlRule } from './semantic-html.js';

const context = (body: string, head = '', overrides: Partial<AuditContext> = {}) =>
  createTestContext(`<html><head>${head}</head><body>${body}</body></html>`, { url: 'https://example.com/about/careers', ...overrides });
const LANDING = '<header>Shop</header><nav>Menu</nav><main><h1>Careers</h1></main><footer>2026</footer>';

describe('an article element', () => {
  const POST = '<script type="application/ld+json">{"@type":"BlogPosting"}</script>';

  it('is not proposed for a landing page, which passes with every other one', async () => {
    const result = await semanticHtmlRule.run(context(LANDING));
    expect(result.status).toBe('pass');
    expect(result.details).not.toHaveProperty('recommendation');
    expect(result.message).not.toContain('article');
    expect((await semanticHtmlRule.run(context('<p>Hi</p>'))).details?.recommendation).not.toContain('<article>');
  });

  it('is the one thing advised where it alone is missing', async () => {
    const { message, details } = await semanticHtmlRule.run(context(LANDING, POST));
    expect(message).toMatch(/adding: article$/);
    expect(details?.recommendation).toMatch(/^Add <article> around/);
    const poor = await semanticHtmlRule.run(context('<main>Hi</main>'));
    expect(poor).toMatchObject({ status: 'fail', message: 'The page has only 1 semantic element, and no <header>, <footer>, <nav>' });
    expect(poor.details?.recommendation).not.toContain('<main>');
  });

  it('is proposed for a post, and what else is missing for any page', async () => {
    expect((await semanticHtmlRule.run(context(LANDING, POST))).message).toContain('adding: article');
    expect((await semanticHtmlRule.run(context('<p>Hi</p>', POST))).details?.recommendation).toContain('<article>');
    expect((await semanticHtmlRule.run(context(LANDING.replaceAll('main', 'div')))).message).toContain('adding: main');
  });
});

describe('a noindex page', () => {
  const NOINDEX = '<meta name="robots" content="noindex">';
  const rules = [contentStructureRule, semanticHtmlRule];
  const POOR = '<h1>Posts of Jane</h1><p>Hi</p>';
  const FULL = `<header>Shop</header><nav><ul><li>Menu</li></ul></nav><main><article><h1>Kettles</h1><h2>Steel</h2><p>${'word '.repeat(40)}</p></article></main><footer>2026</footer>`;

  it('is not told what AI answers would need', async () => {
    for (const rule of rules) {
      for (const page of [context(POOR, NOINDEX), context(POOR, '', { headers: { 'x-robots-tag': 'noindex' } })]) {
        expect(await rule.run(page), rule.id).toMatchObject({ status: 'not-measured', reason: 'not-applicable' });
      }
    }
  });

  it('passes with a good structure, and is judged on a staging site or for other crawlers', async () => {
    for (const rule of rules) {
      expect((await rule.run(context(FULL, NOINDEX))).status, rule.id).toBe('pass');
      expect((await rule.run(context(POOR, NOINDEX, { staging: true }))).status, rule.id).toBe('fail');
      expect((await rule.run(context(POOR, '<meta name="bingbot" content="noindex">'))).status, rule.id).toBe('fail');
    }
  });
});
