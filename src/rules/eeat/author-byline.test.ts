import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { authorBylineRule } from './author-byline.js';

const run = async (html: string) => authorBylineRule.run(createTestContext(html, { url: 'https://example.com/blog/a-post' }));
/** What says that the page is an article, and nothing of its author */
const UNSIGNED = '<script type="application/ld+json">{"@type":"BlogPosting","headline":"A post"}</script>';
const status = async (html: string): Promise<string> => (await run(html)).status;
const post = (line: string, rest = ''): string => `<main><h1>A post</h1>${line}<p>${'word '.repeat(40)}</p>${rest}</main>`;

describe('a name shown under the title', () => {
  it('FIXED is a byline where the folder of author pages has a name in another language', async () => {
    for (const folder of ['yazar', 'yazarlar', 'autor', 'autoren', 'auteur', 'autore']) expect(await status(UNSIGNED + post(`<div><a href="/${folder}/ada-bell">Ada Bell</a><div>${folder}</div></div>`)), folder).toBe('pass');
    for (const href of ['/yazar/', '/yazarkasa/x', '/autorradio/x', '/people/ada-bell']) expect(await status(UNSIGNED + post(`<div><a href="${href}">Ada Bell</a></div>`)), href).toBe('warn');
    expect(await status(UNSIGNED + post('', '<p>We met <a href="/yazar/ada-bell">Ada Bell</a>.</p>'))).toBe('warn');
  });

  it('FIXED is not the name under a quotation', async () => {
    const speaker = '<p class="author">Ada Bell</p>';
    for (const box of [`<blockquote>Good work.${speaker}</blockquote>`, `<div class="c-quote"><p>Good work.</p>${speaker}</div>`, `<section class="Testimonials">${speaker}</section>`]) expect(await status(UNSIGNED + post('', box)), box).toBe('warn');
    // The page's own box may have the class of a post that quotes
    expect(await status(`${UNSIGNED}<article class="post format-quote">${post(speaker)}</article>`)).toBe('pass');
    expect(await status(UNSIGNED + post(speaker, '<blockquote>Good work.</blockquote>'))).toBe('pass');
  });

  it('is a byline when it is linked, has an account, or stands beside its picture', async () => {
    for (const line of [
      '<div><a href="/now/author/jane-doe"><span>Jane Doe</span></a><time>May 1, 2020</time></div>',
      '<div><div>Jane Doe</div><div><a href="https://twitter.com/janedoe">@janedoe</a></div></div>',
      '<p><strong>Jane Doe</strong> · <a href="https://x.com/example">@example</a> · May 1, 2020</p>',
      '<div><img src="j.jpg" alt="Jane Doe"><strong>Jane Doe</strong><span>7 min read</span></div>',
      '<section><div class="x_avatarGroup"><span>JD</span></div><p>Jane Doe</p></section>',
    ]) {
      expect(await status(post(line)), line).toBe('pass');
    }
  });

  it('is a labelled fact beside the article', async () => {
    expect(await status(post('', '<aside><dl><dt>Authors</dt><dd><a href="https://github.com/jd"></a></dd></dl></aside>'))).toBe('pass');
  });

  it('is no picture of a menu, no account of the subject and no name in the text', async () => {
    const menu = '<nav><a href="/sofas"><img alt="Corner Sofas" src="s.jpg">Corner Sofas</a></nav>';
    expect(await status(UNSIGNED + menu + post(''))).toBe('warn');
    expect(await status(UNSIGNED + post('<p>A new chapter for Jane Doe. Preview: janedoe.test <a href="https://x.com/example">@example</a></p>'))).toBe('warn');
    expect(await status(UNSIGNED + post('<div><img src="c.png" alt="Apple Calendar"><span>Apple Calendar</span><span>Plan calls</span></div>'))).toBe('warn');
    expect(await status(UNSIGNED + post('', '<p>We met <a href="/author/jane-doe">Jane Doe</a>.</p>'))).toBe('warn');
  });
});

it('asks no service or product page for a writer, however long it is', async () => {
  const text = `<h1>House cleaning</h1>${`<h2>Prices</h2><p>${'word '.repeat(80)}</p>`.repeat(10)}`;
  const at = async (type: string) => (await authorBylineRule.run(createTestContext(`<script type="application/ld+json">[{"@type":"${type}","name":"House cleaning"},{"@type":"FAQPage"}]</script><main>${text}</main>`, { url: 'https://example.com/house-cleaning-prices' }))).status;
  expect(await at('Product')).toBe('not-measured');
  expect(await at('Service')).toBe('not-measured');
  expect(await at('Organization')).toBe('not-measured');
  // A review of a product is an article
  const review = `<script type="application/ld+json">[{"@type":"Article"},{"@type":"Product"}]</script><main>${text}</main>`;
  expect((await authorBylineRule.run(createTestContext(review, { url: 'https://example.com/house-cleaning-prices' }))).status).toBe('warn');
});

it('reads the byline of many authors', async () => {
  const names = 'Jane Doe, John Roe, Ada Moe, Max Poe, Eva Joe, Tom Loe, Kim Noe, Sam Zoe, Ben Boe, Amy Coe and Dan Foe';
  expect(await status(post(`<p class="author">\n   ${names}<br>\n   4 November 2026</p>`))).toBe('pass');
});

it('says so when the JSON-LD that names the author does not parse', async () => {
  const result = await run(`<meta property="og:type" content="article"><meta property="article:published_time" content="2026-01-02"><script type="application/ld+json">{"@type":"Article","author":{"name":"Jane Doe"},}</script>${post('')}`);
  expect(result.status).toBe('warn');
  expect(result.message).toContain('does not parse');
});
