/**
 * Markup of sites these rules were not written against, shortened: what is not
 * a problem there, and beside it the nearest thing that is.
 */
import { describe, expect, it } from 'vitest';
import type { AuditContext, AuditRule } from '../../types.js';
import { createTestContext, createTestSite } from '../../testing/test-context.js';
import * as cheerio from 'cheerio';
import { articleLinksRule } from './article-links.js';
import { brokenHtmlRule } from './broken-html.js';
import { dateAgreementRule } from './date-agreement.js';
import { duplicateH1Rule } from './duplicate-h1.js';
import { hierarchyRule } from './heading-hierarchy.js';
import { contentUniqueRule } from './heading-unique.js';
import { hiddenTextRule } from './hidden-text.js';
import { keywordStuffingRule } from './keyword-stuffing.js';
import { isArticlePage, listsOtherPages } from './page-kind.js';
import { readingLevelRule } from './reading-level.js';
import { staleCopyrightRule } from './stale-copyright.js';
import { thinVsSiteRule } from './thin-vs-site.js';
import { titleSameAsH1Rule } from './title-same-as-h1.js';
import { titlePatternRule } from './title-pattern.js';
import { countWords, extractMainContent } from './utils/text-extractor.js';
import { wordCountRule } from './word-count.js';

const URL_ = 'https://example.com/a-story-about-phones';
const run = async (rule: AuditRule, body: string, extra: Partial<AuditContext> = {}, head = '') =>
  rule.run(createTestContext(`<html lang="en"><head>${head}</head><body>${body}</body></html>`, { url: URL_, ...extra }));

const letters = (n: number): string => (n < 26 ? '' : letters(Math.floor(n / 26) - 1)) + String.fromCharCode(97 + (n % 26));
/** `count` different words, in sentences of ten */
const prose = (count: number, from = 0): string =>
  Array.from({ length: count }, (_, i) => `w${letters(i + from)}${i % 10 === 9 ? '.' : ''}`).join(' ');
const links = (count: number, name = 'Bölüm'): string => Array.from({ length: count }, (_, i) => `<a href="/${name}-${i}">${name} ${letters(i)}</a>`).join(' ');
const words = (html: string): number => countWords(extractMainContent(cheerio.load(html)));

const ARTICLE = '<script type="application/ld+json">{"@type":"NewsArticle","headline":"Phones"}</script>';
const CHROME = `<div class="push-menu scroll-thin" id="pushMenu"><h3>Kategoriler</h3>${links(100)}</div>`;
const FOOTER = `<div class="webtekno-footer bg-white">${links(100, 'Alt')}</div>`;

describe('a second set of sites', () => {
  const OG = '<meta property="og:type" content="article"><meta property="article:published_time" content="2021-03-22">';
  const HOST = 'https://example.com';
  const article = (path: string, body: string): boolean => isArticlePage(cheerio.load(`<head>${OG}</head><body>${body}</body>`), HOST + path);

  it('takes og:type article for an article only where the page is made like one', () => {
    const card = '<article><h2><a href="/2026/12/a">A</a></h2><time datetime="2026-12-01">Dec 1</time></article>';
    expect(article('/', `<h1>Home</h1>${card}`)).toBe(false);
    expect(article('/articles/', `<h1>Articles</h1>${card.repeat(10)}`)).toBe(false);
    expect(article('/category/privacy/', `<h1>Privacy</h1>${card}`)).toBe(false);
    expect(article('/the-newsletter/', '<main><h1>Newsletter</h1><form><input type="email"></form></main>')).toBe(false);
    expect(article('/printed-books/', '<main><h1>Books</h1><div><h2>One</h2><li class="meta-box--published">Published on May 2026</li></div></main>')).toBe(false);

    expect(article('/2021/03/guide/', '<article><h1>Guide</h1></article>')).toBe(true);
    expect(article('/2021/03/guide/', '<main><h1>Guide</h1><time datetime="2021-03-22">Mar 22</time><h2>Part</h2></main>')).toBe(true);
    // An article that names neither author nor date is the one to report
    expect(article('/a-guide-to-phones/', `<main><h1>Guide</h1><h2>A</h2><h2>B</h2><h2>C</h2>${`<p>${prose(40)}</p>`.repeat(20)}</main>`)).toBe(true);
  });

  it('counts sentences in linked cards as writing, and their titles as links', () => {
    const cards = (text: string) => Array.from({ length: 20 }, (_, i) => `<a href="https://github.com/${i}"><h3>Forms ${letters(i)}</h3><p>${text}</p></a>`).join('');
    const page = (text: string) => listsOtherPages(cheerio.load(`<body><main><h1>Roadmap</h1><p>${prose(20)}</p>${cards(text)}</main></body>`), `${HOST}/roadmap`);
    expect(page('We introduced new signal APIs for flexible asynchronous data handling.')).toBe(false);
    expect(page('Signals and forms')).toBe(true);
  });

  it('content-word-count leaves the pages of a visitor alone', async () => {
    expect((await run(wordCountRule, '<h1>Favorilerim</h1>', { url: `${HOST}/favorilerim` })).status).toBe('not-measured');
    expect((await run(wordCountRule, '<h1>Fotolar</h1>', { url: `${HOST}/fotolar` })).status).toBe('fail');
  });

  it('counts Chinese words, which no space divides', () => {
    expect(words('<p>联合国儿童基金会致力于保护每一个儿童的权利</p>')).toBeGreaterThan(8);
    expect(words('<p>two words 儿童</p>')).toBe(3);
  });

  it('content-keyword-stuffing does not count the names in a list of links', async () => {
    const text = (extra: string) => `<h1>Speed test</h1><p>${prose(260)}</p>${extra}`;
    const names = (tag: (i: number) => string) => `<ul>${Array.from({ length: 45 }, (_, i) => tag(i)).join('')}</ul>`;
    expect((await run(keywordStuffingRule, text(names((i) => `<li><a href="/t-${i}">${letters(i)}z Generator</a></li>`)))).status).toBe('pass');
    expect((await run(keywordStuffingRule, text(names((i) => `<li>${letters(i)}z generator</li>`)))).status).toBe('pass');
  });

  it('content-broken-html reads an attribute written twice in the source', async () => {
    const link = (rest: string) => run(brokenHtmlRule, '<h1>A</h1>', {}, `<link rel="preload" href="/a.woff2" media="(prefers-reduced-data: no-preference)" ${rest}>`);
    const twice = await link('as="font" media="screen"');
    expect(twice.status).toBe('warn');
    expect(JSON.stringify(twice.details)).toContain('<link media>');
    expect((await link('as="font" title="media=1 media=2"')).status).toBe('pass');
    // A stray quote opens no value, and what follows it is no list of attributes
    expect((await run(brokenHtmlRule, '<a href="/a"" target="_blank" title="a _blank b _blank">A</a>')).status).toBe('pass');
  });

  it('content-date-agreement reads "Updated" as the day of an update', async () => {
    const page = (label: string) => run(dateAgreementRule, `<li><span>${label}</span> <time datetime="2022-05-25">May 25, 2022</time></li>`, { url: `${HOST}/2021/03/guide/` });
    expect((await page('Updated')).status).toBe('pass');
    expect((await page('Published')).status).toBe('warn');
  });

  it('content-hidden-text leaves the choices of a filter alone', async () => {
    const choice = (name: string) => `<label class="checkbox"><input type="checkbox"> <span>${name}</span></label>`;
    const hidden = (inner: string) => run(hiddenTextRule, `<button>Filtrele</button><div id="types" style="display: none">${inner}</div>`);
    expect((await hidden(['Yazar', 'Seslendiren', 'Çevirmen', 'Fotoğraf', 'Derleyici', 'Çizer', 'Müziklendiren', 'Sadeleştiren', 'Editör', 'Kapak'].map(choice).join(''))).status).toBe('pass');
    expect((await hidden(`${choice('Yazar')}<p>${prose(40)}</p>`)).status).toBe('warn');
  });

  it('content-heading-unique leaves a basket in the site header out', async () => {
    const cart = '<div class="cart"><h4>Sepetim</h4></div>';
    expect((await run(contentUniqueRule, `<div id="header">${cart}</div><main><h2>Sepetim</h2></main>`)).status).toBe('pass');
    expect((await run(contentUniqueRule, `<main>${cart}<h2>Sepetim</h2></main>`)).status).toBe('warn');
  });

  it('content-stale-copyright reads a footer built from a div', async () => {
    const now = Date.parse('2026-12-28');
    const year = (html: string) => run(staleCopyrightRule, html, { now });
    expect((await year('<div class="footer footer--desktop"><span>© 2026 Kitap</span></div>')).details).toMatchObject({ years: [2026] });
    expect((await year('<div class="site-footer"><div class="footer-bottom">© 2019 Kitap</div></div>')).details).toMatchObject({ years: [2019] });
    expect((await year('<main><div class="card-footer">© 2019 Photo</div></main>')).details).toMatchObject({ years: [] });
  });

  it('content-title-same-as-h1 reads a logo by its alternative text', async () => {
    const page = (title: string) => run(titleSameAsH1Rule, '<h1><a href="/"><img src="/l.svg" alt="Smashing Magazine"></a></h1>', {}, `<title>${title}</title>`);
    expect((await page('Smashing Magazine')).status).toBe('warn');
    expect((await page('Smashing Magazine: For Designers')).message).toBe('Title tag and H1 heading are different');
  });

  it('content-duplicate-h1 lets two languages share the name of the site, not a sentence', async () => {
    const page = (path: string, lang: string, h1 = 'Example') => ({ url: HOST + path, html: `<html lang="${lang}"><body><h1>${h1}</h1><p>${path}</p></body></html>` });
    const { contexts } = await createTestSite([page('/', 'en'), page('/fr', 'fr'), page('/one', 'es'), page('/two', 'es'), page('/tr', 'tr', 'Başarılı Markaların Altyapısı'), page('/de', 'de', 'Başarılı Markaların Altyapısı')]);
    const status = async (path: string) => (await duplicateH1Rule.run(contexts.get(HOST + path)!)).status;
    expect(await status('/fr')).toBe('pass');
    expect(await status('/one')).toBe('warn');
    expect(await status('/de')).toBe('warn');
  });

  it('content-thin-vs-site holds no page to a median of unlike ones', async () => {
    const page = (path: string, count: number) => ({ url: HOST + path, html: `<html lang="en"><body><main><h1>H</h1><p>${prose(count)}</p></main></body></html>` });
    const { contexts } = await createTestSite([page('/a', 400), page('/b', 420), page('/c', 440), page('/d', 460), page('/licence', 178), page('/empty', 25)]);
    const verdict = (path: string) => thinVsSiteRule.run(contexts.get(HOST + path)!);
    expect((await verdict('/licence')).status).toBe('not-measured');
    expect((await verdict('/empty')).status).toBe('warn');
    expect((await verdict('/d')).message).toMatch(/^461 words, not under half the \d+ that the pages of the site have/);
  });
});

describe('menus, sidebars and footers built from divs', () => {
  it('counts the page, not the push menu and the footer around it', async () => {
    const result = await run(wordCountRule, `${CHROME}<h1>Pacman</h1><canvas></canvas><p>Oyna</p>${FOOTER}`);
    expect(result.status).toBe('fail');
    expect(result.details).toMatchObject({ wordCount: 2 });
  });

  it('keeps a box by such a name that holds the text or the H1', () => {
    expect(words(`<body><div class="footer-story"><p>${prose(120)}</p></div></body>`)).toBe(120);
    expect(words(`<body><div class="content-and-sidebar"><p>${prose(20)}</p></div></body>`)).toBe(20);
    expect(words(`<body class="no-footer-ad"><p>${prose(20)}</p></body>`)).toBe(20);
    expect(words(`<body><div class="mobile-menu"><h1>Our menu</h1><p>${prose(20)}</p></div></body>`)).toBe(22);
    // The list beside a sidebar, not the sidebar
    expect(words(`<body><div class="plp-product-list__side-bar"><span>${prose(60)}</span></div></body>`)).toBe(60);
  });

  it('leaves out a list of links beside <main>, and keeps text beside it', () => {
    const page = (beside: string) => `<body><app-root><docs-navigation>${beside}</docs-navigation><main><h1>Output</h1><p>${prose(30)}</p></main></app-root></body>`;
    expect(words(page(links(40, 'angular')))).toBe(31);
    expect(words(page(`<p>${prose(25, 50)}</p>`))).toBe(56);
  });

  it('leaves out the comment form', () => {
    expect(words(`<body><p>${prose(20)}</p><div id="respond" class="comment-respond"><p>Your email address will not be published.</p></div></body>`)).toBe(20);
  });
});

describe('content-article-links', () => {
  it('does not count teasers of other stories, the menu or a link to the top', async () => {
    const teasers = Array.from({ length: 20 }, (_, i) => `<a href="/story-${i}"><div><h4>Story</h4></div></a>`).join('');
    const result = await run(articleLinksRule, `${CHROME}<h1>Phones</h1><p>${prose(200)} <a href="/a">one</a> <a href="/b">two</a></p>${teasers}<a href="#top">Back to top</a>${FOOTER}`, {}, ARTICLE);
    expect(result.status).toBe('pass');
  });

  it('still finds an article stuffed with links, and one with none', async () => {
    expect((await run(articleLinksRule, `<h1>Phones</h1><p>${prose(200)} ${links(14, 'x')}</p>`, {}, ARTICLE)).status).toBe('warn');
    expect((await run(articleLinksRule, `<h1>Phones</h1><p>${prose(400)}</p>`, {}, ARTICLE)).message).toContain('too low');
  });

  it('does not judge an index that a plugin marks Article', async () => {
    const result = await run(articleLinksRule, `<main><h1>Almanac</h1>${links(80, 'property')}</main>`, {}, ARTICLE);
    expect(result.details).toMatchObject({ isArticle: false });
  });
});

describe('pages that forward at once', () => {
  const FORWARD = '<title>Redirecting</title><meta http-equiv="refresh" content="0; url=/overview">';
  const BODY = '<pre>Redirecting to <a href="/overview">/overview</a></pre>';
  it.each([wordCountRule, hierarchyRule])('$id does not judge one', async (rule) => {
    expect((await run(rule, BODY, {}, FORWARD)).status).toBe('not-measured');
  });
  it.each([
    ['a timed refresh', '<meta http-equiv="refresh" content="30; url=/overview">'],
    ['a page that reloads itself', '<meta http-equiv="refresh" content="0">'],
    ['a page that forwards to itself', `<meta http-equiv="refresh" content="0; url=${URL_}">`],
  ])('still judges %s', async (_, head) => {
    expect((await run(wordCountRule, BODY, {}, head)).status).toBe('fail');
  });
});

describe('text a script writes', () => {
  const data = `var data = [{"text": "${prose(80).replace(/\./g, ',')}"}]; for (var i in data) { $(".quotes").append(data[i].text); }`;
  const page = `<h1>Quotes to Scrape</h1><script>${data}</script>`;

  it('is not called thin when the HTML holds the text in a script', async () => {
    expect(await run(wordCountRule, page)).toMatchObject({ status: 'not-measured', reason: 'needs-render' });
  });

  it('is counted in the rendered page', async () => {
    const rendered$ = cheerio.load(`<body><h1>Quotes</h1><p>${prose(400)}</p></body>`);
    expect(await run(wordCountRule, page, { rendered$ })).toMatchObject({ status: 'pass', details: { wordCount: 401, servedWordCount: 3 } });
  });

  it('still finds an empty page whose script writes no text, and one that renders empty', async () => {
    expect((await run(wordCountRule, '<h1>Hello</h1><script>document.getElementById("y").textContent = "2026";</script>')).status).toBe('fail');
    expect((await run(wordCountRule, page, { rendered$: cheerio.load('<body><h1>Quotes</h1><div class="cookie-banner"><p>We use cookies.</p></div></body>') })).status).toBe('fail');
  });
});

describe('content-keyword-stuffing', () => {
  const card = (i: number) => `<div class="card"><span>chair${letters(i)}</span><span>Price</span><span>£${i}.50</span><span>Review: ${i} out of 5 stars</span><button>Compare</button></div>`;
  const cards = Array.from({ length: 30 }, (_, i) => card(i)).join('');

  it('reads the labels of product cards once', async () => {
    expect((await run(keywordStuffingRule, `<h1>Chairs</h1><p>${prose(230)}</p>${cards}`)).status).toBe('pass');
  });

  it('does not read code samples', async () => {
    expect((await run(keywordStuffingRule, `<p>${prose(230)}</p><pre><code>${'width: 100px; '.repeat(60)}</code></pre>`)).status).toBe('pass');
  });

  it('still finds a word repeated in the text, and takes one alone on a line for a label', async () => {
    expect((await run(keywordStuffingRule, `<p>${prose(230)} ${'cheap '.repeat(40)}</p>`)).status).toBe('warn');
    expect((await run(keywordStuffingRule, `<p>${prose(230)}</p>${'<div><span>cheap</span></div>'.repeat(40)}`)).status).toBe('pass');
  });

  it('still finds the stuffed text under a shop category', async () => {
    const list = '<script type="application/ld+json">{"@type":"ItemList","numberOfItems":30}</script>';
    const stuffed = `<div class="seo-text">${prose(230)} ${'cheap '.repeat(40)}</div>`;
    expect((await run(keywordStuffingRule, `<h1>Chairs</h1>${cards}`, {}, list)).status).toBe('pass');
    expect((await run(keywordStuffingRule, `<h1>Chairs</h1>${cards}${stuffed}`, {}, list)).status).toBe('warn');
  });
});

describe('content-reading-level', () => {
  const HARD = 'Organizational interoperability necessitates comprehensive architectural consideration of heterogeneous infrastructure dependencies. '.repeat(12);
  it('does not score product labels, a form or a list of teasers', async () => {
    const labels = Array.from({ length: 60 }, () => '<div><span>Cabinet</span> <span>£5.50</span> <span>Previous price: £7.25</span></div>').join('');
    expect((await run(readingLevelRule, `<h1>Storage</h1><p>New.</p>${labels}`)).status).toBe('not-measured');
    expect((await run(readingLevelRule, `<h1>Log in</h1><form>${'<label>Your name</label> '.repeat(40)}</form>`)).status).toBe('pass');
  });
  it('still scores hard sentences, on a biography at /author/ and beside labels', async () => {
    expect((await run(readingLevelRule, `<h1>Jane</h1><p>${HARD}</p>`, { url: 'https://example.com/author/jane-austen' })).status).toBe('warn');
    expect((await run(readingLevelRule, `<h1>Cabinet</h1><p>${HARD}</p><p>${HARD}</p>${'<span>Price £5.50</span> '.repeat(20)}`)).status).toBe('warn');
  });
});

describe('headings', () => {
  it('does not start the page at the title of a menu before it', async () => {
    expect((await run(hierarchyRule, `${CHROME}<h1>Phones</h1><h2>Models</h2>`)).status).toBe('pass');
    expect((await run(hierarchyRule, `${CHROME}<h2>Models</h2><h1>Phones</h1>`)).status).toBe('warn');
    expect((await run(hierarchyRule, `${CHROME}<h1>Phones</h1><h3>Models</h3>`)).status).toBe('warn');
  });

  it('does not compare the page with its sidebar, or one block drawn for two widths', async () => {
    const sidebar = '<div class="detail-sidebar"><h3>Models</h3></div>';
    const twice = '<div class="gallery hidden md:block"><h2>Pictures</h2></div><div class="gallery md:hidden"><h2>Pictures</h2></div>';
    expect((await run(contentUniqueRule, `<h1>Phones</h1><h2>Models</h2><p>${prose(40)}</p>${sidebar}${twice}`)).status).toBe('pass');
  });

  it('still finds two headings with one text', async () => {
    expect((await run(contentUniqueRule, '<h1>Phones</h1><h2>Models</h2><h2>Models</h2>')).status).toBe('warn');
    const thrice = '<div class="hidden md:block"><h2>Pictures</h2></div><div class="md:hidden"><h2>Pictures</h2></div><h2>Pictures</h2>';
    expect((await run(contentUniqueRule, thrice)).status).toBe('warn');
  });
});

describe('content-hidden-text', () => {
  const TEXT = 'cheap running shoes, buy cheap running shoes online, the best cheap running shoes store in town';
  it('leaves code files, tab groups and scripts alone', async () => {
    expect((await run(hiddenTextRule, `<div class="docs-code-multifile" style="display: none"><pre><code>${TEXT}</code></pre></div>`)).status).toBe('pass');
    expect((await run(hiddenTextRule, `<div class="docs-tab-group" style="display: none;"><p>${TEXT}</p></div>`)).status).toBe('pass');
    expect((await run(hiddenTextRule, `<p style="display: none !important;"><label>&#916;<textarea></textarea></label><script>${TEXT}</script></p>`)).status).toBe('pass');
  });
  it('still finds hidden copy that has a line of code in it', async () => {
    expect((await run(hiddenTextRule, `<div style="display:none"><p>${TEXT}</p><code>x</code></div>`)).status).toBe('warn');
  });
});

describe('content-date-agreement', () => {
  const LD = '<script type="application/ld+json">{"@type":"Article","datePublished":"2026-12-01"}</script>';
  const card = '<article class="in-article-card"><h3>Older</h3><time datetime="2011-05-02">2011</time></article>';
  it('leaves out the dates of linked cards, and reads a time with an empty datetime', async () => {
    const result = await run(dateAgreementRule, `<article><h1>alpha()</h1><time datetime="">Dec 1, 2026</time>${card}</article>`, {}, LD);
    expect(result).toMatchObject({ status: 'pass', details: { sources: [{ year: 2026 }, { year: 2026 }] } });
  });
  it('still finds a page that shows another year', async () => {
    expect((await run(dateAgreementRule, `<article><h1>alpha()</h1><time datetime="">Dec 1, 2019</time>${card}</article>`, {}, LD)).status).toBe('warn');
    expect((await run(dateAgreementRule, '<h1>alpha()</h1><article><time datetime="2019-01-01">2019</time></article>', {}, LD)).status).toBe('warn');
  });
});

describe('content-stale-copyright', () => {
  const now = Date.UTC(2026, 11, 28);
  it.each([
    ['© Inter IKEA Systems B.V 1999-2026', 'pass', [2026]],
    ['© ScrapeMe 2026', 'pass', [2026]],
    ['© ScrapeMe 2019', 'warn', [2019]],
    ['© Acme. Since 1985', 'pass', []],
  ])('%s', async (text, status, years) => {
    expect(await run(staleCopyrightRule, `<footer>${text}</footer>`, { now } as Partial<AuditContext>)).toMatchObject({ status, details: { years } });
  });
});

describe('page kinds', () => {
  it('knows a list by its make, and an article by its own', async () => {
    const teasers = Array.from({ length: 9 }, (_, i) => `<h3><a href="/p-${i}">Post ${i}</a></h3><p>${prose(40, i)}</p>`).join('');
    expect(listsOtherPages(cheerio.load(`<main><h1>Ideas</h1>${teasers}</main>`), 'https://example.com/ideas')).toBe(true);
    // A landing page that ends in teasers, an article that does, a biography
    expect(listsOtherPages(cheerio.load(`<main>${'<h2>Feature</h2>'.repeat(12)}${teasers}</main>`), 'https://example.com/popups')).toBe(false);
    // A customer story: its own text, then the cards of the other stories, whose first lines are not its text
    const cards = Array.from({ length: 9 }, (_, i) => `<div class="card"><h3><a href="/customer-stories/${i}">Story ${i}</a></h3><p>${prose(30, i * 30)}</p></div>`).join('');
    const story = 'https://example.com/customer-stories/somfy';
    expect(listsOtherPages(cheerio.load(`<main><h1>Somfy</h1><section><h2>Results</h2><p>${prose(200)}</p></section><section>${cards}</section></main>`), story)).toBe(false);
    // Its tiles still are names of other pages: only its own text is read for repeated words
    const tiles = Array.from({ length: 60 }, (_, i) => `<h3><a href="/cat/${i}">Bathroom ${letters(i)}x</a></h3>`).join('');
    const category = (text: string) => run(keywordStuffingRule, `<main><h1>Bathroom</h1><section><p>${text}</p></section><section>${tiles}</section></main>`);
    expect(await category(prose(400))).toMatchObject({ status: 'pass' });
    expect(await category(`${prose(250)} ${'Buy bathroom now. '.repeat(60)}`)).toMatchObject({ status: 'warn' });
    expect(listsOtherPages(cheerio.load(`<main><h1>Stories</h1><p>${prose(30)}</p><section>${cards}</section></main>`), story)).toBe(true);
    expect(listsOtherPages(cheerio.load(`<head>${ARTICLE}</head><main><h1>Phones</h1>${teasers}</main>`), URL_)).toBe(false);
    expect(listsOtherPages(cheerio.load(`<h1>Jane</h1><p>${prose(200)}</p>`), 'https://example.com/author/jane')).toBe(false);
  });

  it('does not take a short WordPress page for an article because a plugin marks it so', () => {
    const page = (cls: string, text: string) => cheerio.load(`<html><head>${ARTICLE}</head><body class="${cls}"><p>${text}</p></body></html>`);
    expect(isArticlePage(page('page page-id-397510', prose(60)), URL_)).toBe(false);
    expect(isArticlePage(page('page page-id-397510', prose(400)), URL_)).toBe(true);
    expect(isArticlePage(page('single single-post postid-7', prose(60)), URL_)).toBe(true);
  });
});

describe('against the rest of the crawl', () => {
  const page = (path: string, title: string, body: string, head = '') => ({ url: `https://example.com${path}`, html: `<html><head><title>${title}</title>${head}</head><body>${body}</body></html>` });

  it('reads a bullet as the separator of a title', async () => {
    const titles = ['Signals • Angular', 'Pipes • Angular', 'Forms • Angular', 'Router • Angular', 'Playground'];
    const { contexts } = await createTestSite(titles.map((title, i) => page(`/p${i}`, title, '<p>x</p>')));
    expect((await titlePatternRule.run(contexts.get('https://example.com/p0')!)).message).toContain('"angular"');
    expect((await titlePatternRule.run(contexts.get('https://example.com/p4')!)).status).toBe('warn');
  });

  it('does not hold a list of products or a redirect page to the length of the others', async () => {
    const text = (i: number) => `<p>${prose(600, i * 700)}</p>`;
    const { contexts } = await createTestSite([
      ...Array.from({ length: 5 }, (_, i) => page(`/p${i}`, `P${i}`, text(i))),
      page('/collection', 'C', `<p>${prose(100)}</p>`, '<script type="application/ld+json">{"@type":"ItemList"}</script>'),
      page('/docs', 'Redirecting', '<a href="/p1">/p1</a>', '<meta http-equiv="refresh" content="0; url=/p1">'),
      page('/short', 'S', `<p>${prose(100)}</p>`),
    ]);
    const status = async (path: string) => (await thinVsSiteRule.run(contexts.get(`https://example.com${path}`)!)).status;
    expect(await status('/collection')).toBe('pass');
    expect(await status('/docs')).toBe('not-measured');
    expect(await status('/short')).toBe('warn');
  });
});

describe('headers, templates and menus of a large public site', () => {
  it('reads the header of a section, not the header of the site', () => {
    const doc = (cls: string) => `<main><header class="${cls}"><h2>computed</h2><p>${prose(20)}</p><nav>${links(5)}</nav></header><p>${prose(30)}</p></main>`;
    expect(words(doc('docs-reference-header'))).toBe(51);
    expect(words(doc('site-header'))).toBe(30);
    expect(words(`<main><article><header><code>linkedSignal options</code></header><p>${prose(30)}</p></article></main>`)).toBe(32);
    expect(words(`<header><h1>Shop</h1><p>${prose(20)}</p></header><main><p>${prose(30)}</p></main>`)).toBe(30);
    expect(words(`<main><header><a href="/">Logo</a>${links(5)}</header><p>${prose(30)}</p></main>`)).toBe(30);
  });

  it('does not call a list a script fills from a template thin', async () => {
    const list = (script: string) => run(wordCountRule, `<h1>Activities</h1><p>We don't have any results</p>${script}`);
    expect(await list('<script type="text/x-kendo-tmpl" id="t"><div>#: Title #</div></script>')).toMatchObject({ status: 'not-measured', reason: 'needs-render' });
    // WooCommerce prints this one on every page
    expect((await list('<script type="text/template" id="tmpl-variation-template"></script>')).status).toBe('fail');
  });

  it('tells a closed menu panel from hidden copy in the header', async () => {
    const panel = (inside: string) => run(hiddenTextRule, `<header class="site-header"><div class="mega-menu-layout" style="display:none">${inside}</div></header>`);
    expect((await panel(`<h2>Data at the organisation</h2><ul>${links(12, 'Dashboards')}</ul>`)).status).toBe('pass');
    expect((await panel(`<p>${prose(40)}</p>${links(3)}`)).status).toBe('warn');
    const title = `Sudan conflict and refugee crisis, ${prose(20)}`;
    const cut = (shown: string) => run(hiddenTextRule, `<main><a href="/r"><span class="trimmed">${shown}</span><span style="display: none">${title}</span></a></main>`);
    expect((await cut('Sudan conflict and refugee crisis...')).status).toBe('pass');
    expect((await cut('Read more about our reports...')).status).toBe('warn');
    expect((await run(hiddenTextRule, `<main><div style="display:none">${links(12, 'Dashboards')}</div></main>`)).status).toBe('warn');
  });

  it('does not take the titles of listed reports for stuffing', async () => {
    const report = (i: number) => `<div class="item"><a href="/item/${i}"><h3>World health statistics ${letters(i)}q</h3></a><p>Health statistics of ${letters(i)}z</p></div>`;
    const reports = Array.from({ length: 40 }, (_, i) => report(i)).join('');
    const features = Array.from({ length: 50 }, (_, i) => `<h2>${letters(i)}p</h2>`).join('');
    const publications = (text: string) => run(keywordStuffingRule, `<main><p>${text}</p>${features}<div>${reports}</div></main>`);
    expect((await publications(prose(300))).status).toBe('pass');
    expect((await publications(`${prose(250)} ${'World health statistics now. '.repeat(50)}`)).status).toBe('warn');
  });

  it('reads a description a shop prints twice once', async () => {
    const text = 'There is a bud on this plant. To support its weight, the legs and trunk grow thick and strong. It will bloom into a large flower soon, when it lies in the sun. ' + 'The bud grows as the plant takes in light and rain, and a sweet smell means it is close to its bloom.';
    const extra = '<li>Seed</li><li>Overgrow</li>';
    expect((await run(readingLevelRule, `<main><h1>Ivysaur</h1><p>${text}</p><ul>${extra}</ul><div id="tab-description"><p>${text}</p></div></main>`)).status).toBe('not-measured');
    const more = 'The cat sat on the mat. The dog ran to the park. We like to play in the sun all day. A bird sat in the tree and sang a song to us. Then we all went home to eat and rest. It was a good day for us.';
    expect((await run(readingLevelRule, `<main><h1>Ivysaur</h1><p>${text}</p><p>${more}</p></main>`)).status).toBe('warn');
  });
});
