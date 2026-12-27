import { describe, expect, it } from 'vitest';
import { diffPages, pageLines, type PageDiff } from './page-diff.js';
import { htmlLines, textLines } from './lines.js';
import { isHash, normalForm } from './noise.js';
import { diffSequence } from './sequence.js';

/** What the values of one build and one request look like on four kinds of site, written by hand */
interface Build {
  /** Text a person edits */
  text: string;
  hash: (n: number) => string;
  build: string;
  nonce: string;
  time: string;
  epoch: string;
}
const HASHES = [
  ['3f9a1c2b', '77aa01bc9d', 'a81c55e0'],
  ['b04e7d19', '1c2d3e4f5a', '09fe77d2'],
];
const build = (which: 0 | 1, text = 'Popups that convert visitors.'): Build => ({
  text,
  hash: (n) => HASHES[which]![n]!,
  build: which === 0 ? 'xY7kLm2Pq9RsTuVwXyZ01' : 'Ab3dEf5Gh8JkLmNoPqR42',
  nonce: which === 0 ? 'MTIzNDU2Nzg5MA==' : 'OTg3NjU0MzIxMA==',
  time: which === 0 ? '2026-12-24T09:15:00.123Z' : '2026-12-25T18:40:31.900Z',
  epoch: which === 0 ? '1798103700' : '1798224031',
});

const next = (b: Build) =>
  `<!DOCTYPE html><html lang="en"><head><meta charSet="utf-8"/><title>Shop</title><link rel="preload" href="/_next/static/media/inter.${b.hash(0)}.woff2" as="font"/>` +
  `<link rel="stylesheet" href="/_next/static/css/${b.hash(1)}.css?dpl=dpl_${b.build}" data-precedence="next"/><script src="/_next/static/chunks/webpack-${b.hash(0)}.js" async="" nonce="${b.nonce}"></script>` +
  `<script src="/_next/static/chunks/${b === undefined ? '' : parseInt(b.hash(2).slice(0, 2), 16)}-${b.hash(2)}.js" async=""></script><script src="/_next/static/${b.build}/_buildManifest.js" defer=""></script></head>` +
  `<body class="__className_${b.hash(0).slice(0, 6)}"><main class="Hero_root__${b.build.slice(0, 5)}"><h1>${b.text}</h1><p>Free for 14 days.</p><button aria-controls="radix-:r${b.hash(0)[1]}:">Menu</button></main>` +
  `<script id="__NEXT_DATA__" type="application/json">{"props":{"pageProps":{"plan":"Basic","requestId":"${b.build}"}},"page":"/","query":{},"buildId":"${b.build}","isFallback":false}</script>` +
  `<script nonce="${b.nonce}">self.__next_f.push([1,"0:{\\"buildId\\":\\"${b.build}\\",\\"assetPrefix\\":\\"\\",\\"src\\":\\"/_next/static/chunks/app/page-${b.hash(1)}.js\\"}"])</script></body></html>`;

const nuxt = (b: Build) => `<!DOCTYPE html><html><head><meta charset="utf-8">
<link rel="modulepreload" as="script" crossorigin href="/_nuxt/${b.build.slice(0, 8)}.js">
<link rel="stylesheet" href="/_nuxt/entry.${b.build.slice(0, 8)}.css" integrity="sha384-${b.build}">
</head><body><div id="__nuxt"><section class="hero" data-v-${b.hash(0)}><h1 data-v-${b.hash(0)}>${b.text}</h1><p data-v-${b.hash(0)}>Free for 14 days.</p></section></div>
<script type="application/json" data-nuxt-data="nuxt-app" id="__NUXT_DATA__">[{"state":1,"serverRendered":true,"prerenderedAt":${b.epoch}123,"path":"/"}]</script>
<script>window.__NUXT__={};window.__NUXT__.config={public:{},app:{baseURL:"/",buildId:"${b.hash(0)}-1111-4222-8333-${b.hash(1)}ab",buildAssetsDir:"/_nuxt/"}}</script></body></html>`;

const webflow = (b: Build) => `<!DOCTYPE html><!-- Last Published: ${b.time.startsWith('2026-12-24') ? 'Thu Dec 24 2026 09:15:00' : 'Fri Dec 25 2026 18:40:31'} GMT+0000 (Coordinated Universal Time) --><html data-wf-page="64a1b2c3d4e5f60718293a4b" data-wf-site="64a1b2c3d4e5f60718293a00" lang="en"><head>
<link href="https://cdn.prod.website-files.com/64a1b2c3d4e5f60718293a00/css/shop.webflow.shared.${b.hash(1)}.min.css" rel="stylesheet" type="text/css" integrity="sha384-${b.nonce}" crossorigin="anonymous"/></head>
<body><div class="section hero w-container"><h1 class="heading-2">${b.text}</h1><p>Free for 14 days.</p></div>
<script src="https://cdn.prod.website-files.com/64a1b2c3d4e5f60718293a00/js/webflow.schunk.${b.hash(1)}${b.hash(0)}.js" type="text/javascript"></script></body></html>`;

const wordpress = (b: Build) => `<!DOCTYPE html>
<html lang="en-US">
<head>
<link rel='stylesheet' id='wp-block-library-css' href='https://shop.test/wp-includes/css/dist/block-library/style.min.css?ver=${b.epoch}' media='all' />
<link rel="stylesheet" href="https://shop.test/wp-content/cache/autoptimize/css/autoptimize_${b.hash(0)}${b.hash(1)}0a1b2c.css" />
<script id="shop-js-extra">
/* <![CDATA[ */
var shop = {"ajaxurl":"https:\\/\\/shop.test\\/wp-admin\\/admin-ajax.php","ajax_nonce":"${b.hash(1)}","currency":"USD"};
/* ]]> */
</script>
</head>
<body class="home page-template-default page page-id-12">
<h1>${b.text}</h1>
<p>Free for 14 days.</p>
<form><input type="hidden" id="_wpnonce" name="_wpnonce" value="${b.hash(1)}" /><input type="hidden" name="_wp_http_referer" value="/" /></form>
<p class="ago">Updated ${b.epoch.endsWith('1') ? '3 minutes' : '2 hours'} ago</p>
</body>
</html>
<!-- Performance optimized by W3 Total Cache. Served from: shop.test @ ${b.time.slice(0, 10)} ${b.time.slice(11, 19)} by W3 Total Cache -->`;

const SITES = { next, nuxt, webflow, wordpress };
const rowsOf = (diff: PageDiff) => diff.hunks.flatMap((hunk) => hunk.rows).filter((row) => row.type !== 'same');

describe.each(Object.entries(SITES))('a new build of a %s page', (name, page) => {
  const [old, now] = [page(build(0)), page(build(1))];

  it('is no change, and says what it left out', () => {
    const diff = diffPages(old, now, { view: 'html' });
    expect(rowsOf(diff)).toEqual([]);
    expect(diff).toMatchObject({ identical: false, changed: false, hunks: [] });
    expect(diff.noise.hidden).toBeGreaterThan(2);
    expect(diff.noise.samples[0]!.before).not.toBe(diff.noise.samples[0]!.after);
    expect(diff.notice).toContain('Only values that change with every build or request differ');
    const text = diffPages(old, now);
    expect(text.changed).toBe(false);
    expect(text.noise.hidden).toBe(name === 'wordpress' ? 1 : 0);
  });

  it('with one edited heading is that heading, side by side', () => {
    const edited = page(build(1, 'Popups that convert readers.'));
    for (const view of ['text', 'html'] as const) {
      const diff = diffPages(old, edited, { view });
      expect(diff.summary).toMatchObject({ changed: 1, added: 0, removed: 0 });
      const [row] = rowsOf(diff);
      expect(row!.type).toBe('changed');
      expect(row!.before!.parts!.filter((part) => part.changed).map((part) => part.text)).toEqual(['visitors']);
      expect(row!.after!.parts!.filter((part) => part.changed).map((part) => part.text)).toEqual(['readers']);
      expect(row!.before!.parts!.map((part) => part.text).join('')).toBe(row!.before!.text);
      if (view === 'text') expect(row!.after).toMatchObject({ tag: 'h1', text: 'Popups that convert readers.' });
    }
  });

  it('shows everything with raw, and hides nothing', () => {
    const edited = page(build(1, 'Popups that convert readers.'));
    const diff = diffPages(old, edited, { view: 'html', raw: true });
    expect(diff.noise).toEqual({ hidden: 0, differences: 0, kinds: {}, samples: [] });
    const all = JSON.stringify(rowsOf(diff));
    expect(all).toContain(build(0).hash(1));
    expect(all).toContain(build(1).hash(1));
    expect(all).toContain('readers');
    expect(rowsOf(diff).length).toBeGreaterThan(diffPages(old, edited, { view: 'html' }).summary.changed);
  });
});

describe('what is a change, and not noise', () => {
  const differs = (before: string, after: string, view: 'html' | 'text' = 'html') => diffPages(before, after, { view }).changed;

  it.each([
    ['a price', '<p>$19</p>', '<p>$29</p>'],
    ['a date in the text', '<p>Updated 2026-12-24</p>', '<p>Updated 2026-12-25</p>'],
    ['a date in structured data', '<script type="application/ld+json">{"dateModified":"2026-12-24T10:00:00Z"}</script>', '<script type="application/ld+json">{"dateModified":"2026-12-25T10:00:00Z"}</script>'],
    ['a <time>', '<time datetime="2026-12-24">x</time>', '<time datetime="2026-12-25">x</time>'],
    ['a picture with a hashed name', '<img src="/hero.3f9a1c2b.png">', '<img src="/hero.b04e7d19.png">'],
    ['a canonical', '<link rel="canonical" href="https://a.test/a">', '<link rel="canonical" href="https://a.test/b">'],
    ['a robots tag', '<meta name="robots" content="index">', '<meta name="robots" content="noindex">'],
    ['a video', '<iframe src="https://www.youtube.com/embed/dQw4w9WgXcQ"></iframe>', '<iframe src="https://www.youtube.com/embed/aB3dE5fG7hI"></iframe>'],
    ['a video in a query', '<a href="https://youtube.com/watch?v=dQw4w9WgXcQ">x</a>', '<a href="https://youtube.com/watch?v=aB3dE5fG7hI">x</a>'],
    ['another script', '<script src="/jquery.min.js"></script>', '<script src="/zepto.min.js"></script>'],
    ['a class', '<p class="card__title">x</p>', '<p class="card__label">x</p>'],
    ['an attribute that went', '<a href="/" rel="nofollow">x</a>', '<a href="/">x</a>'],
    ['a value in page state', '<script>window.s={"plan":"Basic"}</script>', '<script>window.s={"plan":"Pro"}</script>'],
  ])('%s', (_, before, after) => {
    expect(differs(before, after)).toBe(true);
  });

  it.each([
    ['attribute order, quotes and spacing', `<a class="x  y" href='/'>x</a>`, '<a\n  href="/" class="x y">x</a>', 'formatting'],
    ['a CSRF token', '<meta name="csrf-token" content="aaa">', '<meta name="csrf-token" content="bbb">', 'token'],
    ['a session id in a link', '<a href="/cart?sid=81f2">x</a>', '<a href="/cart?sid=99c0">x</a>', 'cache-buster'],
    ['a picture with a version', '<img src="/logo.png?v=17">', '<img src="/logo.png?v=18">', 'cache-buster'],
    ['generated class names', '<p class="css-1q2w3e">x</p>', '<p class="css-9o8i7u">x</p>', 'generated-name'],
    ['a UUID in state', '<script>s={"id":"3f2504e0-4f89-41d3-9a0c-0305e82c3301"}</script>', '<script>s={"id":"9a0c04e0-4f89-41d3-9a0c-0305e82c4412"}</script>', 'token'],
  ])('leaves out %s, by name', (_, before, after, kind) => {
    const diff = diffPages(before, after, { view: 'html' });
    expect(diff.changed).toBe(false);
    expect(Object.keys(diff.noise.kinds)).toEqual([kind]);
  });

  it('knows the hashed names bundlers write, whatever letters the hash falls on', () => {
    // Digits only, a word's shape, all letters: each was once taken for a change
    const pairs = [
      ['/_next/static/chunks/main-6142336445.js', '/_next/static/chunks/main-5a79385877.js'],
      ['/_next/static/chunks/7d0-1a2b3c4d5e6f7a8b.js', '/_next/static/chunks/7d0-9f8e7d6c5b4a3f2e.js'],
      ['/_next/static/chunks/0wqvz2~gzszws.js', '/_next/static/chunks/wqvz_~gzszws~.js'],
      ['/assets/user-menu-TuerXxSc.js', '/assets/user-menu-BkX3-9_z.js'],
      ['/_nuxt/RfhmOqFs.js', '/_nuxt/DlAUqK2U.js'],
      ['/_nuxt/entry.czgJirii.css', '/_nuxt/entry.D-_3kLm0.css'],
    ];
    for (const pair of pairs) {
      const [before, after] = pair.map((src) => `<script src="${src}"></script>`);
      expect([pair, differs(before!, after!)]).toEqual([pair, false]);
    }
    expect(differs('<script src="/assets/carousel.js">', '<script src="/assets/lightbox.js">')).toBe(true);
    expect(differs('<script src="/js/user-menu.js">', '<script src="/js/user-cart.js">')).toBe(true);
  });

  it('knows a hash from a word or a version', () => {
    for (const hash of ['3f9a1c', 'b04e7d19', 'DlAUqK2U', 'BkX3-9_z', '20261225']) expect([hash, isHash(hash)]).toEqual([hash, true]);
    for (const word of ['jquery', 'facade', 'bootstrap5', 'Component', 'analytics', 'min', '2', 'webflow', 'MenuItem']) expect([word, isHash(word)]).toEqual([word, false]);
    expect(normalForm('<script src="/js/jquery-3.7.1.min.js">', 'tag')).toContain('jquery-3.7.1.min.js');
  });
});

it('counts what it left out in one unit: the kinds add up to the total', () => {
  const page = (n: string) => `<meta name="csrf-token" content="${n}"><script nonce="${n}">window.__t=17981037${n}</script><link rel="stylesheet" href="/_next/static/css/${n}a1b2c3d4e5f6.css">`;
  const { noise, changed } = diffPages(page('11'), page('22'), { view: 'html' });
  expect(changed).toBe(false);
  // The script has a nonce and a time: two differences in one line
  expect(noise).toMatchObject({ hidden: 3, differences: 4, kinds: { token: 1, nonce: 1, timestamp: 1, 'asset-hash': 1 } });
});

describe('a changed line', () => {
  it('marks the edit, and what the build changed apart from it', () => {
    const [row] = rowsOf(
      diffPages('<a class="btn css-1q2w3e" data-v-3f9a1c2b href="/old">Go</a>', '<a class="btn css-9o8i7u" data-v-b04e7d19 href="/new">Go</a>', { view: 'html' })
    );
    expect(row!.after!.parts).toEqual([
      { text: '<a', changed: false },
      { text: ' class="btn css-9o8i7u" data-v-b04e7d19', changed: false, noise: true },
      { text: ' href="/', changed: false },
      { text: 'new', changed: true },
      { text: '">Go</a>', changed: false },
    ]);
  });
});

describe('the lines of a page', () => {
  it('are the source, cut and never rewritten', () => {
    const odd = `<!doctype html>\r\n<p title="a > b">x < y <b>bold</b> tail\n\n<!-- c --><script>if (a<b) { x("</p>"); }</script><textarea><b>no</b></textarea><br/><unclosed attr="`;
    for (const html of [odd, ...Object.values(SITES).map((page) => page(build(0)))]) {
      expect(htmlLines(html).map((line) => line.raw).join('')).toBe(html);
    }
  });

  it('know where they stand in the file', () => {
    const lines = htmlLines('<html>\n<body>\n\n  <h1>One</h1>\n  <p>Two</p>\n</body>\n</html>').map((line) => [line.number, line.raw.trim()]);
    expect(lines).toContainEqual([4, '<h1>One</h1>']);
    expect(lines).toContainEqual([5, '<p>Two</p>']);
  });

  it('of its text are the blocks a visitor reads', () => {
    const html = '<head><title>t</title></head><body><nav><a href="/">Home</a> <a href="/x">Shop</a></nav><h2>Hi  <b>there</b></h2>loose<p>One<br>two</p><script>no</script><noscript>no</noscript></body>';
    expect(textLines(html).map((line) => [line.tag, line.raw])).toEqual([['nav', 'Home Shop'], ['h2', 'Hi there'], ['body', 'loose'], ['p', 'One'], ['p', 'two']]);
  });
});

describe('the result', () => {
  const page = (lines: string[]) => `<body>${lines.map((line) => `<p>${line}</p>`).join('')}</body>`;
  const lines = Array.from({ length: 100 }, (_, i) => `Paragraph number ${i}`);

  it('folds what did not change, and counts it', () => {
    const edited = [...lines];
    edited[10] = 'Paragraph number ten';
    edited.splice(60, 1);
    edited.splice(80, 0, 'Quite new');
    const diff = diffPages(page(lines), page(edited), { context: 2 });
    expect(diff.summary).toEqual({ added: 1, removed: 1, changed: 1, unchanged: 98 });
    expect(diff.hunks.map((hunk) => [hunk.skipped, hunk.rows.map((row) => row.type[0]).join('')])).toEqual([[8, 'sscss'], [45, 'ssrss'], [16, 'ssass']]);
    const shown = diff.hunks.reduce((n, hunk) => n + hunk.skipped + hunk.rows.length, 0);
    expect(shown + diff.skippedAfter).toBe(101);
    expect(diff.hunks[1]!.rows[2]).toEqual({ type: 'removed', before: { line: 61, tag: 'p', text: 'Paragraph number 60' } });
  });

  it('is empty for one and the same page', () => {
    expect(diffPages(page(lines), page(lines))).toMatchObject({ identical: true, changed: false, hunks: [], notice: null, summary: { unchanged: 100 } });
  });

  it('says when only the HTML changed', () => {
    expect(diffPages('<p>x</p>', '<p class="a">x</p>').notice).toContain('visible text is the same');
  });

  it('counts the rows it leaves out', () => {
    const diff = diffPages(page(lines), page(lines.map((_, i) => `Something else ${i * 7}`)), { maxRows: 10 });
    expect(diff.hunks.flatMap((hunk) => hunk.rows)).toHaveLength(10);
    expect(diff.omittedRows).toBeGreaterThan(80);
    expect(diff.notice).toContain(`${diff.omittedRows} more rows are not shown`);
  });

  it('shows a very long line around its change', () => {
    const long = (word: string) => `<p>${'a'.repeat(5000)}${word}${'b'.repeat(5000)}</p>`;
    const [row] = rowsOf(diffPages(long('ONE'), long('TWO')));
    expect(row!.before!.text).toContain('ONE');
    expect(row!.after!.text).toContain('TWO');
    expect(row!.before!.text.length).toBeLessThan(2100);
    expect(row!.before!.clipped).toBe(8003);
  });
});

describe('reading the lines a diff folded away', () => {
  const lines = (edit: string) => Array.from({ length: 40 }, (_, i) => `<p>${i === 20 ? edit : `Line ${i}`}</p>`).join('\n');
  const [before, after] = [lines('Old words'), lines('New words')];

  it('gives the rest of the page, in place', () => {
    const folded = diffPages(before, after, { context: 2 });
    const [hunk] = folded.hunks;
    expect(hunk).toMatchObject({ skipped: 18, from: 18 });
    const range = (from: number, count: number) => diffPages(before, after, { range: { from, count } }).hunks[0]?.rows ?? [];
    const last = 40 - folded.skippedAfter;
    const whole = [...range(hunk!.from - hunk!.skipped, hunk!.skipped), ...hunk!.rows, ...range(last, folded.skippedAfter)];
    expect(whole).toEqual(diffPages(before, after, { context: 40 }).hunks[0]!.rows);
    expect(whole).toHaveLength(40);
    expect(range(40, 10)).toEqual([]);
  });

  it('works on two files that are the same', () => {
    const diff = diffPages(before, before, { range: { from: 5, count: 2 } });
    expect(diff.hunks[0]!.rows.map((row) => row.after?.text)).toEqual(['Line 5', 'Line 6']);
  });

  it('reads one page a slice at a time, and finds text in it', () => {
    expect(pageLines(before, { view: 'html', from: 39, count: 5 })).toEqual({ view: 'html', total: 40, from: 39, lines: [{ line: 40, text: '<p>Line 39</p>' }] });
    expect(pageLines(before, { search: 'LINE 3' })).toMatchObject({ view: 'text', total: 11, lines: { 0: { text: 'Line 3', tag: 'p' }, length: 11 } });
  });
});

describe('the sequence comparison', () => {
  /** Length of the longest common subsequence, the slow and sure way */
  function lcs(a: number[], b: number[]): number {
    const row = new Array<number>(b.length + 1).fill(0);
    for (const x of a) {
      let corner = 0;
      b.forEach((y, j) => {
        const above = row[j + 1]!;
        row[j + 1] = x === y ? corner + 1 : Math.max(above, row[j]!);
        corner = above;
      });
    }
    return row[b.length]!;
  }

  /** Whether a line occurs once on both sides, past what the sides start and end with */
  function hasAnchor(a: number[], b: number[]): boolean {
    let [start, end] = [0, 0];
    while (start < a.length && start < b.length && a[start] === b[start]) start++;
    while (end < a.length - start && end < b.length - start && a.at(-1 - end) === b.at(-1 - end)) end++;
    const [x, y] = [a, b].map((list) => list.slice(start, list.length - end));
    const once = (list: number[], value: number) => list.filter((one) => one === value).length === 1;
    return x!.some((value) => once(x!, value) && once(y!, value));
  }

  it('matches only equal lines, in order, and as many as there are where nothing is unique', () => {
    let seed = 7;
    let longest = 0;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let round = 0; round < 400; round++) {
      const letters = 2 + random(6);
      const twice = (list: number[]) => [...list, ...list];
      const a = twice(Array.from({ length: random(20) }, () => random(letters)));
      const b = twice(Array.from({ length: random(20) }, () => random(letters)));
      const { matches, coarseGaps } = diffSequence(a, b);
      expect(coarseGaps).toBe(0);
      let [i, j, total] = [0, 0, 0];
      for (const match of matches) {
        expect(match.before).toBeGreaterThanOrEqual(i);
        expect(match.after).toBeGreaterThanOrEqual(j);
        expect(a.slice(match.before, match.before + match.length)).toEqual(b.slice(match.after, match.after + match.length));
        [i, j, total] = [match.before + match.length, match.after + match.length, total + match.length];
      }
      // Patience prefers a unique line over a longer match, by design; without one the match is the longest
      if (!hasAnchor(a, b)) {
        expect(total).toBe(lcs(a, b));
        longest++;
      }
    }
    expect(longest).toBeGreaterThan(100);
  });
});

describe('a large page', () => {
  const timed = (before: string, after: string, view: 'html' | 'text') => {
    const started = performance.now();
    const diff = diffPages(before, after, { view });
    return { diff, ms: performance.now() - started };
  };
  const row = (n: number, word: string) => `<div class="row"><span>${word}</span><i></i><a href="/p/${n}">Item ${n}</a></div>`;

  it('of 2 MB is compared line by line in a moment', () => {
    const rows = Array.from({ length: 30_000 }, (_, i) => row(i, 'same'));
    const edited = rows.map((one, i) => (i % 500 === 3 ? row(i, 'edited') : one));
    for (const view of ['html', 'text'] as const) {
      const { diff, ms } = timed(rows.join('\n'), edited.join('\n'), view);
      expect(diff.summary.changed).toBe(60);
      expect(diff.granularity).toBe('line');
      expect(ms).toBeLessThan(8000);
    }
  }, 60_000);

  it('with nothing in common, or nothing unique, ends too, in blocks, and says so', () => {
    const tags = ['<br>', '<hr>', '<b>', '<i>', '</b>'];
    let seed = 11;
    const soup = () => Array.from({ length: 400_000 }, () => tags[(seed = (seed * 48271) % 2147483647) % tags.length]).join('');
    const { diff, ms } = timed(soup(), soup(), 'html');
    expect(diff.granularity).toBe('block');
    expect(diff.notice).toContain('changed too much to compare line by line');
    expect(diff.omittedRows).toBeGreaterThan(0);
    expect(ms).toBeLessThan(15_000);
    // One endless line, with no place to cut it
    const line = timed(`<p>${'x1'.repeat(1_000_000)}</p>`, `<script>${'ab.js?'.repeat(300_000)}</script>`, 'html');
    expect(line.ms).toBeLessThan(8000);
  }, 60_000);
});
