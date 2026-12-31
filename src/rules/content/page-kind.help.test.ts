/** A help center's page speaks for the company: nobody shares it, signs it or proves it */
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { authorBylineRule } from '../eeat/author-byline.js';
import { citationsRule } from '../eeat/citations.js';
import { shareButtonsRule } from '../social/share-buttons.js';
import { isHelpUrl } from './page-kind.js';

const rules = [shareButtonsRule, citationsRule, authorBylineRule];
const article = (extra = '') =>
  `<html><head><script type="application/ld+json">{"@type":"Article"}</script></head><body><main><h1>Set up a domain</h1><p>Open the <a href="https://dns.test/records">records</a>.</p>${extra}</main></body></html>`;
const run = (url: string, extra?: string) => Promise.all(rules.map((rule) => rule.run(createTestContext(article(extra), { url }))));

describe('an article of a help center', () => {
  it('needs no share buttons, sources or byline', async () => {
    for (const url of ['https://example.com/help/articles/domain', 'https://example.com/support/article/domain', 'https://support.example.com/domain', 'https://help.example.com/articles/domain']) {
      for (const result of await run(url)) expect(result, `${url} ${result.ruleId}`).toMatchObject({ status: 'not-measured', reason: 'not-applicable' });
    }
  });

  it('is not the post of a blog', async () => {
    for (const url of ['https://example.com/blog/help-your-team', 'https://example.com/blog/domain', 'https://example.com/help', 'https://example.com/blog/support/domain', 'https://example.com/news/help/domain', 'https://example.com/blog/category/support/domain', 'https://example.com/support/news/domain', 'https://example.com/articles/help/domain', 'https://help.example.com/blog/domain', 'https://support.example.com/news/domain']) {
      expect((await run(url)).map(({ status }) => status), url).toEqual(['warn', 'warn', 'warn']);
    }
  });

  it('passes with what it has', async () => {
    const extra = '<a href="https://www.w3.org/TR/dns">Standard</a><p class="byline">By Jane Doe</p><a href="https://www.facebook.com/sharer/?u=x">f</a><a href="https://twitter.com/intent/tweet?url=x">x</a>';
    expect((await run('https://example.com/help/articles/domain', extra)).map(({ status }) => status)).toEqual(['pass', 'pass', 'pass']);
  });

  it('is known by a folder or the host, not by the site it is on', () => {
    expect(isHelpUrl('https://support.test/domain')).toBe(false);
    expect(isHelpUrl('https://example.com/support')).toBe(false);
    expect(isHelpUrl('not an address')).toBe(false);
  });
});
