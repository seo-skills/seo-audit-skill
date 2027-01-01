import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { aboutPageRule } from './about-page.js';
import { authorBylineRule } from './author-byline.js';
import { contentDatesRule } from './content-dates.js';

const statusOf = async (rule: typeof aboutPageRule, html: string, url = 'https://ornek.test/') => (await rule.run(createTestContext(html, { url }))).status;
const linked = (link: string) => `<html><body><h1>Title</h1><p>Some words.</p><footer>${link}</footer></body></html>`;

describe('a page that says who is behind the site, under another name', () => {
  it.each([
    ['the team at the top of the site', '<a href="https://ornek.test/team">Team</a>'],
    ['the team in one language', '<a href="/en/team/">People</a>'],
    ['"Get to know us" in Turkish', '<a href="/bizi-taniyin"><img src="a.png" alt=""></a>'],
    ['the same words as text', '<a href="/kurumsal/1">Bizi Tanıyın</a>'],
    ['"Who is Ornek?" in Turkish', '<a href="/kurumsal/1">Ornek Kimdir?</a>'],
  ])('%s', async (_, link) => {
    expect(await statusOf(aboutPageRule, linked(link))).toBe('pass');
  });

  it.each([
    ['a plan named Team', '<a href="/pricing/team">Team</a>'],
    ['a question about somebody else', '<a href="/kurumsal/1">Ada Bell Kimdir?</a>'],
  ])('is not %s', async (_, link) => {
    expect(await statusOf(aboutPageRule, linked(link))).toBe('warn');
  });
});

describe('dates in Dublin Core', () => {
  const article = (meta: string) => `<html><head>${meta}<script type="application/ld+json">{"@context":"https://schema.org","@type":"Article","headline":"T"}</script></head><body><h1>T</h1></body></html>`;

  it.each(['<meta name="dcterms.modified" content="2026-12-10">', '<meta name="DC.date.issued" content="2025-01-31">', '<meta name="DC.Date" content="2025">'])('counts %s', async (meta) => {
    expect(await statusOf(contentDatesRule, article(meta), 'https://ornek.test/guide')).toBe('pass');
  });

  it.each(['<meta name="dcterms.title" content="Budget 2026">', '<meta name="dcterms.modified" content="">'])('does not count %s', async (meta) => {
    expect(await statusOf(contentDatesRule, article(meta), 'https://ornek.test/guide')).toBe('warn');
  });
});

describe('a page nobody signs', () => {
  const long = `<html><body><h1>Title</h1>${'<h2>Part</h2>'.repeat(4)}${`<p>${'word '.repeat(60)}</p>`.repeat(14)}</body></html>`;

  it.each(['https://ornek.test/license/2026-12-21', 'https://ornek.test/donate/sponsor-a-water-project'])('%s needs no byline', async (url) => {
    expect(await statusOf(authorBylineRule, long, url)).toBe('not-measured');
  });

  it('while one elsewhere does when it says that it is an article, and not for its length', async () => {
    const said = '<head><meta property="og:type" content="article"><meta property="article:published_time" content="2026-01-02"></head><body>';
    expect(await statusOf(authorBylineRule, long.replace('<body>', said), 'https://ornek.test/how-to-license-a-photo')).toBe('warn');
    expect(await statusOf(authorBylineRule, long, 'https://ornek.test/how-to-license-a-photo')).toBe('not-measured');
  });
});
