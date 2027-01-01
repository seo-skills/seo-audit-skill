/** A help center's page speaks for the company: nobody shares it, signs it or proves it */
import { load } from 'cheerio';
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { authorBylineRule } from '../eeat/author-byline.js';
import { citationsRule } from '../eeat/citations.js';
import { shareButtonsRule } from '../social/share-buttons.js';
import { isArticlePage, isHelpUrl } from './page-kind.js';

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
    for (const url of ['https://example.com/blog/help-your-team', 'https://example.com/blog/domain', 'https://example.com/help', 'https://example.com/blog/support/domain', 'https://example.com/news/help/domain', 'https://example.com/support/news/domain', 'https://example.com/articles/help/domain', 'https://help.example.com/blog/domain', 'https://support.example.com/news/domain']) {
      expect((await run(url)).map(({ status }) => status), url).toEqual(['warn', 'warn', 'warn']);
    }
  });

  it('asks nothing of a category of a blog', async () => {
    expect((await run('https://example.com/blog/category/support/domain')).map(({ status }) => status)).toEqual(['not-measured', 'pass', 'not-measured']);
  });

  it('is not the news of a site in another language', async () => {
    for (const path of ['haberler/destek/x', 'haber/destek/x', 'destek/haberler/x', 'destek/duyurular/x', 'aktuelles/hilfe/x', 'hilfe/nachrichten/x', 'noticias/ayuda/x', 'actualites/aide/x', 'actualit%C3%A9s/aide/x']) {
      expect((await run(`https://example.com/${path}`)).map(({ status }) => status), path).toEqual(['warn', 'warn', 'warn']);
    }
    for (const path of ['destek/x', 'yardim/hesap/x', 'hilfe/konto/x', 'ayuda/cuenta/x', 'aide/compte/x', 'aide/articles/x', 'destek/hesap/haberler']) expect(isHelpUrl(`https://example.com/${path}`), path).toBe(true);
  });

  it('leaves what an article is as it was', () => {
    const page = load('<main><h1>Set up a domain</h1><p>Open the records.</p></main>');
    expect(isArticlePage(page, 'https://example.com/news/x')).toBe(true);
    expect(isArticlePage(page, 'https://example.com/haberler/x')).toBe(false);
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
