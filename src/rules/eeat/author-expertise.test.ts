import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { authorExpertiseRule } from './author-expertise.js';

const TEXT = `<p>${'We measured this for a year and write down what we found. '.repeat(20)}</p>`;
const run = (body: string, head = '') =>
  authorExpertiseRule.run(
    createTestContext(`<html><head><meta property="og:type" content="article"><meta property="article:published_time" content="2026-01-02">${head}</head><body><main><h1>Title</h1>${body}${TEXT}</main></body></html>`, { url: 'https://www.sample.org/blog/post' })
  );

describe('eeat-author-expertise: who is the author', () => {
  it.each([
    ['the agency that built the site', '', '<meta name="author" content="studio.test">'],
    ['its designer', '', '<meta name="author" content="Studio Ltd"><meta name="designer" content="Studio Ltd">'],
    ['a sentence about the company', '', '<meta name="author" content="One of the oldest companies of the country, with many firms in it">'],
    ['a label', '<div class="gutter-author">Press Release</div>', ''],
    ['the publisher with its full name', '', '<meta name="author" content="SÁMPLE – The Foundation of Samples">'],
    ['the publisher\'s blog', '', '<meta name="author" content="Sample Blog">'],
    ['the authors of a list in boxes of any name', '<div><div class="entry"><h2><a href="/blog/a">A</a></h2><p class="entry-author">Ada Bell</p></div><div class="entry"><h2><a href="/blog/b">B</a></h2><p class="entry-author">Cora Finch</p></div></div>', ''],
    ['the speaker of a quotation', '<blockquote class="c-quote"><p>Good work.</p><span class="c-quote__author">Ada Bell</span></blockquote>', ''],
    ['the authors of other posts', '<ul><li><h3><a href="/blog/a">A</a></h3><span class="author">Ada Bell</span></li><li><h3><a href="/blog/b">B</a></h3><span class="author">Cora Finch</span></li></ul>', ''],
  ])('does not ask %s for credentials', async (_, body, head) => {
    expect((await run(body, head)).reason).toBe('not-applicable');
  });

  it('asks the two authors of one article for theirs, beside a list of other posts too', async () => {
    const authors = '<p class="entry-author">Ada Bell</p><p class="entry-author">Cora Finch</p>';
    expect((await run(authors)).status).toBe('warn');
    expect((await run(`${authors}<div><div class="entry"><h2><a href="/blog/a">A</a></h2><p class="entry-author">Kay McNulty</p></div></div>`)).status).toBe('warn');
    expect((await run(`<div>${authors}<h2><a href="/blog/a">A</a></h2><h2><a href="/blog/b">B</a></h2></div>`)).status).toBe('warn');
  });

  it.each(['The Example Team', 'Örnek Üniversitesi Bilgi İşlem Daire Başkanlığı Web Takımı', 'BİLGİ İŞLEM DAİRE BAŞKANLIĞI', 'Basın Müdürlüğü', 'WEBMASTER'])('FIXED does not ask %s for credentials', async (name) => {
    expect(await run('', `<meta name="author" content="${name}">`)).toMatchObject({ status: 'not-measured', reason: 'not-applicable', message: expect.stringContaining('not a person') });
  });

  it('still passes a team with its own author page on the site', async () => {
    const head = '<meta name="author" content="Editorial Team"><script type="application/ld+json">{"@type":"Article","author":{"@type":"Person","name":"Editorial Team","url":"https://www.sample.org/author/editorialteam"}}</script>';
    expect((await run('', head)).status).toBe('pass');
  });

  it('FIXED reads the same team in the byline as no person', async () => {
    const team = '<meta name="author" content="The Example Team">';
    const byline = (name: string) => `<a class="post-author" href="/people"><img class="author-image" src="/a.png" alt=""><p class="author">${name}</p></a>`;
    expect(await run(byline('The Example Team'), team)).toMatchObject({ status: 'not-measured', reason: 'not-applicable' });
    expect((await run(byline('Ada Bell, The Example Team'), team)).status).toBe('warn');
  });

  it.each([
    ['a name alone', '"Ada Bell"'],
    ['a name without a type', '{"name":"Ada Bell"}'],
    ['a list of them', '["Ada Bell"]'],
  ])('FIXED asks the person JSON-LD gives as %s', async (_, author) => {
    const head = (value: string) => `<meta name="author" content="The Example Team"><script type="application/ld+json">{"@type":"Article","author":${value}}</script>`;
    expect((await run('', head(author))).status).toBe('warn');
  });

  it.each(['"The Example Team"', '"Sample"', '{"@type":"Organization","name":"Example Corp"}', '"https://www.sample.org/"'])('takes no team, publisher or address in JSON-LD for a person: %s', async (author) => {
    const head = `<meta name="author" content="The Example Team"><script type="application/ld+json">{"@type":"Article","author":${author}}</script>`;
    expect((await run('', head)).status).toBe('not-measured');
  });

  it('FIXED asks a person named with their department', async () => {
    expect((await run('<p class="byline">By Ada Bell, Marketing Department</p>')).status).toBe('warn');
    expect((await run('<p class="byline">Ada Bell - Marketing Department</p>')).status).toBe('warn');
  });

  it('still asks a person named beside the team, or whose name only holds such a word', async () => {
    const team = '<meta name="author" content="The Example Team">';
    expect((await run('<div class="byline">By Ada Bell</div>', team)).status).toBe('warn');
    expect((await run('', `${team}<script type="application/ld+json">{"@type":"Article","author":{"@type":"Person","name":"Ada Bell"}}</script>`)).status).toBe('warn');
    expect((await run('<p class="byline">Yazar: Ayşe Yılmaz</p>')).message).toMatch(/^The page names Ayşe Yılmaz as its author/);
    expect((await run('<p class="byline">Ada Steam</p>')).status).toBe('warn');
  });

  it('reads a job title in the author\'s box', async () => {
    expect((await run('<div class="author-box"><h5>Ada Bell</h5><span>Sr. QA Engineer</span></div>')).status).toBe('pass');
  });

  it('still asks a person named in a byline, in any script', async () => {
    for (const name of ['By Ada Bell', 'Von Ada Bell', 'Jane van Doe', '山田 花子']) expect((await run(`<div class="byline">${name}</div>`)).status, name).toBe('warn');
  });

  it.each([
    ['a meta author alone, which a template fills with the company', '', '<meta name="author" content="Bell Engines">'],
    ['an account name', '<p class="byline">by adal42</p>', ''],
    ['a desk', '<p class="byline">Newsroom</p>', ''],
    ['a page that does not say it is an article', '', '<meta property="og:type" content="website">'],
  ])('FIXED asks no credentials of %s', async (_, body, head) => {
    expect((await run(body, head)).status).toBe('not-measured');
  });

  it('names the person, not the box around the name', async () => {
    expect((await run('<div class="author"><a href="https://other.test/ada">Ada Bell</a><p>Our Posts</p></div>')).message).toMatch(/^The page names Ada Bell as its author/);
  });
});
