/** When a page is an article for certain, and what the rules that ask something of articles say where it is not */
import { load } from 'cheerio';
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { authorBylineRule } from '../eeat/author-byline.js';
import { authorExpertiseRule } from '../eeat/author-expertise.js';
import { contentDatesRule } from '../eeat/content-dates.js';
import { citationsRule } from '../eeat/citations.js';
import { structuredDataArticleMissingRule } from '../schema/article-missing.js';
import { shareButtonsRule } from '../social/share-buttons.js';
import { isCertainArticle, showsArticle } from './certain-article.js';

const POST = 'https://example.com/blog/a-post';
const TYPE = '<meta property="og:type" content="article">';
const TIME = '<meta property="article:published_time" content="2026-01-02">';
const WRITER = '<meta property="article:author" content="https://social.test/ada">';
const ld = (type: string) => `<script type="application/ld+json">{"@type":"${type}","name":"A"}</script>`;
const LONG = `<p>${'words of a long text that runs on and on '.repeat(120)}</p>`;
/** What makes a page read as an article at any address */
const PROSE = `<h2>One</h2>${LONG}<h2>Two</h2><p>Text</p><h2>Three</h2><p>Text</p>`;
const page = (head: string, body: string) => `<html><head>${head}</head><body>${body}</body></html>`;
const shows = (head: string, body = `<h1>A title</h1>${LONG}`, url = POST) => showsArticle(load(page(head, body)), url);
const certain = (head: string, body = `<h1>A title</h1>${LONG}`, url = POST) => isCertainArticle(load(page(head, body)), url);

describe('a page is an article', () => {
  it('when Open Graph gives both its type and its time', () => {
    expect(shows(TYPE + TIME)).toBe(true);
    expect(shows(TYPE + TIME, `<article><h1>A title</h1>${LONG}</article>`, 'https://example.com/a-title')).toBe(true);
  });

  it('by three signs of which one is a date or an author', () => {
    const DATED = '<article><h1>A title</h1><time datetime="2026-01-02">2 January 2026</time><p>Text</p></article>';
    const SIGNED = '<article><h1>A title</h1><p class="byline">By Ada Bell</p><p>Text</p></article>';
    expect(shows('', DATED)).toBe(true);
    expect(shows('', SIGNED)).toBe(true);
    expect(shows(TYPE, DATED + PROSE, 'https://example.com/why-we-make-lamps')).toBe(true);
    expect(shows(TYPE + WRITER, `<article><h1>A title</h1><p>Text</p></article>${PROSE}`, 'https://example.com/why-we-make-lamps')).toBe(true);
    // Two, and three that a template prints on every page
    expect(shows('', DATED + PROSE, 'https://example.com/why-we-make-lamps')).toBe(false);
    expect(shows(TYPE, '<article><h1>A title</h1><p>Text</p></article>')).toBe(false);
    expect(shows(TYPE + WRITER, `<h1>A title</h1>${PROSE}`, 'https://example.com/why-we-make-lamps')).toBe(false);
  });

  it('when it has a date or an author with its title inside a section of posts', () => {
    const DATED = `<h1>A title</h1><time datetime="2026-01-02">2 January 2026</time>${LONG}`;
    expect(shows('', DATED)).toBe(true);
    expect(shows('', `<h1>A title</h1><p>2 January 2026</p>${LONG}`)).toBe(true);
    expect(shows('', `<h1>A title</h1>${LONG}<p>It was founded on 2 January 2026.</p>`)).toBe(false);
    expect(shows('', `<h1>A title</h1><p class="byline">Ada Bell</p>${LONG}`)).toBe(true);
    // In a box that has a heading of its own, and with another heading before it
    const box = '<div><p class="author">Ada Bell</p><h2>Contents</h2></div>';
    expect(shows('', `<div><h1>A title</h1></div>${box}${LONG}`)).toBe(true);
    expect(shows('', `<div><h1>A title</h1></div>${LONG}<h2>Our events</h2>${box}`)).toBe(false);
  });

  it('when its date has the year first', () => {
    expect(shows('', `<h1>A title</h1><p>2020 August 10</p>${LONG}`)).toBe(true);
    expect(shows('', `<h1>A title</h1><p>2020 people 12</p>${LONG}`)).toBe(false);
  });

  it.each([
    'This article was published on',
    'This story was first published on',
    'Bu haber yayımlandı:',
    'Dieser Artikel wurde veröffentlicht am',
    'Cet article a été publié le',
    'Este artículo fue publicado el',
    'Este artigo foi publicado em',
    'Questo articolo è stato pubblicato il',
    'Dit artikel is gepubliceerd op',
  ])('when a line at its end says "%s" and a date', (line) => {
    const at = (end: string, url = 'https://example.com/news/a-lamp-for-every-room') => shows('', `<h1>A title</h1>${LONG}<section><h2>Contact</h2>${end}</section>`, url);
    const TIME_TAG = '<time datetime="2026-01-02">2 January 2026</time>';
    expect(at(`<p>${line} ${TIME_TAG}</p>`)).toBe(true);
    expect(at(`<p>Next meeting: ${TIME_TAG}</p>`)).toBe(false);
    expect(at(`<p>${line} 2 January</p>`)).toBe(false);
    expect(at(`<blockquote>${line} ${TIME_TAG}</blockquote>`)).toBe(false);
    // A template prints it on the pages of the section too
    expect(at(`<p>${line} ${TIME_TAG}</p>`, 'https://example.com/news/contacts')).toBe(false);
    expect(at(`<p>${line} ${TIME_TAG}</p>`, 'https://example.com/news/press-contact-terms')).toBe(false);
  });

  it('when a template repeats the menu in the content, and its article is mostly text', () => {
    const MENU = `<div>${Array.from({ length: 300 }, (_, n) => `<a href="/p/${n}">A page of the site</a>`).join(' ')}</div>`;
    const SHORT = `<p>${'The lamp stands in the room all evening and shines on the table where we read. '.repeat(10)}</p>`;
    const teaser = (n: number) => `<article><h2><a href="/blog/${n}">A post</a></h2>${SHORT}</article>`;
    // After the title: a menu before it is known for one
    const withMenu = (body: string) => shows('', `<main><h1>A title</h1><p>2 January 2026</p>${MENU}${body}</main>`);
    expect(withMenu(`<article>${SHORT}</article>`)).toBe(true);
    expect(withMenu(`<article>${SHORT}</article><article><a href="/blog/b">Another</a></article>`)).toBe(true);
    expect(withMenu(SHORT)).toBe(false);
    expect(withMenu(`<article>${SHORT}${MENU}</article>`)).toBe(false);
    expect(withMenu(`${teaser(1)}${teaser(2)}`)).toBe(false);
  });

  it('when a shop keeps it in its blog', () => {
    const DATED = `<h1>A title</h1><time datetime="2026-01-02">2 January 2026</time>${LONG}`;
    expect(shows('', DATED, 'https://shop.test/blogs/lamps/a-title')).toBe(true);
    expect(shows('', DATED, 'https://shop.test/blogs/news')).toBe(false);
    expect(shows('', DATED, 'https://shop.test/blogs/news/tagged/brass')).toBe(false);
  });

  it('not for a long text, an address or a date alone', () => {
    expect(shows('')).toBe(false);
    expect(shows('', `<h1>A title</h1>${LONG}`, 'https://example.com/how-to-market-a-shop')).toBe(false);
    expect(shows('', `<h1>A title</h1><time datetime="2026-01-02">2 January 2026</time>${LONG}`, 'https://example.com/a-title')).toBe(false);
  });

  it('when its own data says so, which schema-article-missing does not hear', () => {
    expect(certain(ld('BlogPosting'), undefined, 'https://example.com/a-title')).toBe(true);
    expect(certain('', `<div itemscope itemtype="https://schema.org/Article"><h1>A title</h1>${PROSE}</div>`, 'https://example.com/why-we-make-lamps')).toBe(true);
    expect(shows(ld('BlogPosting'), undefined, 'https://example.com/a-title')).toBe(false);
    // The data of a card is not the page's
    expect(certain('', `<h1>A title</h1>${PROSE}<div itemscope itemtype="https://schema.org/Article"><h3>Other</h3></div>`, 'https://example.com/why-we-make-lamps')).toBe(false);
  });

  it('not when it is something else, whatever a template adds', () => {
    const POSTED = `<article><h1>A title</h1>${LONG}</article>`;
    expect(shows(TYPE + TIME, POSTED, 'https://example.com/a-title')).toBe(true);
    for (const url of ['https://example.com/', 'https://example.com/blog', 'https://example.com/customer-stories', 'https://example.com/blog/category/news', 'https://docs.example.com/a-title', 'https://example.com/privacy-policy', 'https://example.com/investors/calendar/', 'https://example.com/profiles/ada-bell', 'https://example.com/help/articles/a-title']) {
      expect(shows(TYPE + TIME, POSTED, url), url).toBe(false);
    }
    for (const type of ['Product', 'Event', 'Service', 'CollectionPage', 'ItemList']) expect(shows(TYPE + TIME + ld(type)), type).toBe(false);
    for (const type of ['CollectionPage', 'ProfilePage', 'AboutPage']) expect(certain(`${ld(type)}${ld('Article')}`), type).toBe(false);
    const cards = ['a', 'b', 'c'].map((id) => `<article><h2><a href="/blog/${id}">${id}</a></h2></article>`).join('');
    expect(shows(TYPE + TIME, `<h1>News</h1>${cards}`)).toBe(false);
  });

  it('not when it does not read as one: a contact page from the template of a post', () => {
    const template = '<article><h1>Where to find us</h1><time datetime="2026-01-02">2 January 2026</time><p>Street 1</p></article>';
    expect(shows(TYPE, template, 'https://example.com/find-us')).toBe(false);
  });

  it('not in a translated list, by the address of its English copy', () => {
    const list = 'https://example.com/tr/musteri-hikayeleri';
    expect(shows(`${TYPE}${TIME}<link rel="alternate" hreflang="en" href="/customer-stories">`, undefined, list)).toBe(false);
    expect(shows(`${TYPE}${TIME}<link rel="alternate" hreflang="en" href="/customer-stories/acme">`, undefined, `${list}/acme`)).toBe(true);
  });
});

describe('a page under /blog/ that may be a sign-up form or a webinar', () => {
  const FORM = page('', `<h1>Our letter</h1><p class="byline">Ada Bell</p>${LONG}<a href="https://sample.test/">A link</a>`);
  const SAID = page(TYPE + TIME, `<h1>Our letter</h1>${LONG}<a href="https://sample.test/">A link</a>`);

  it.each([authorBylineRule, contentDatesRule, shareButtonsRule, structuredDataArticleMissingRule, authorExpertiseRule])('$id asks nothing of it', async (rule) => {
    // The form of an author has to stand elsewhere: with a name, a page under /blog/ is a post
    const [html, url] = rule === authorExpertiseRule ? [FORM, 'https://example.com/letter'] : [FORM.replace(/<p class="byline">.*?<\/p>/, ''), POST];
    expect(await rule.run(createTestContext(html, { url }))).toMatchObject({ status: 'not-measured', reason: 'not-applicable' });
  });

  it.each([authorBylineRule, shareButtonsRule, structuredDataArticleMissingRule, citationsRule])('$id still asks an article', async (rule) => {
    expect((await rule.run(createTestContext(SAID, { url: POST }))).status).toBe('warn');
  });

  it('asks neither documentation nor an announcement for sources', async () => {
    for (const url of ['https://docs.example.com/a-post', 'https://example.com/press-releases/a-post']) {
      expect((await citationsRule.run(createTestContext(SAID.replace('<head>', `<head>${ld('Article')}`), { url }))).status, url).toBe('pass');
    }
  });

  it('counts a byline and share buttons as advice, which moves no score', () => {
    for (const rule of [authorBylineRule, authorExpertiseRule, shareButtonsRule]) expect(rule.advisory, rule.id).toBe(true);
  });
});

it('takes "sponsored by" for no author', async () => {
  const said = async (line: string) => (await authorBylineRule.run(createTestContext(page(TYPE + TIME, `<h1>A title</h1>${line}${LONG}`), { url: POST }))).status;
  expect(await said('<div class="byline">Sponsored by Example Bank</div>')).toBe('warn');
  expect(await said('<div class="byline">By Ada Bell</div>')).toBe('pass');
});
