/** An application's shell is not a page without words: every rule that counts says so */
import { load } from 'cheerio';
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../../testing/test-context.js';
import { contentStructureRule } from '../../geo/content-structure.js';
import { semanticHtmlRule } from '../../geo/semantic-html.js';
import { wordCountRule } from '../word-count.js';
import { textIsInScript } from './unread-page.js';

const SCRIPT = '<script src="/app.js"></script>';
const page = (body: string) => `<html><body>${body}</body></html>`;
const results = (body: string) => Promise.all([wordCountRule, contentStructureRule, semanticHtmlRule].map((rule) => rule.run(createTestContext(page(body), { url: 'https://example.com/a' }))));
const statuses = async (body: string) => (await results(body)).map(({ status }) => status);

describe('a shell with a root of any name', () => {
  it('is not measured by the rules on words and structure', async () => {
    for (const result of await results(`<shop-root></shop-root>${SCRIPT}`)) {
      expect(result.status, result.ruleId).toBe('not-measured');
      expect(result.reason, result.ruleId).toBe('needs-render');
    }
  });

  it('is judged with no script to fill it, or with a part of the page in it', async () => {
    expect(await statuses('<shop-root></shop-root>')).toEqual(['fail', 'fail', 'fail']);
    for (const part of ['<main><p>Soon</p></main>', '<h1>Shoes</h1>', '<a href="/">Home</a>']) expect(await statuses(`${part}${SCRIPT}`), part).toEqual(['fail', 'fail', 'fail']);
  });
});

describe('the empty root of an application', () => {
  const skip = '<a href="#main">Skip to main content</a>';
  const inScript = (body: string) => textIsInScript(load(page(body)));

  it('is where the text will be, a skip link beside it or not', async () => {
    expect(inScript(`${skip}<div id="app"></div>${SCRIPT}`)).toBe(true);
    expect((await results(`${skip}<div id="app"></div>${SCRIPT}`))[0]).toMatchObject({ status: 'not-measured', reason: 'needs-render' });
  });

  it('is not empty with the search form the server wrote, or a picture', async () => {
    const search = '<main><form><label>Find a room<input name="q"></label></form></main>';
    expect(inScript(`${skip}<div id="app">${search}</div>${SCRIPT}`)).toBe(false);
    expect((await results(`${skip}<div id="app">${search}</div>${SCRIPT}`))[0].status).toBe('fail');
    expect(inScript(`${skip}<div id="app"><img src="/room.jpg" width="800" height="600"></div>${SCRIPT}`)).toBe(false);
    expect(inScript(`${skip}<div id="app"><i class="spin"></i><h4>Loading application...</h4></div>${SCRIPT}`)).toBe(true);
  });

  it('says nothing beside a text, without a script, or in the footer', () => {
    expect(inScript(`<p>${'word '.repeat(120)}</p><div id="app"></div>${SCRIPT}`)).toBe(false);
    expect(inScript(`${skip}<div id="app"></div>`)).toBe(false);
    expect(inScript(`<p>Short text</p><footer><div id="app"></div></footer>${SCRIPT}`)).toBe(false);
  });
});

describe('a part React left to the browser', () => {
  const left = (reason = '', fallback = '<div class="spin"></div>') => `<!--$!--><template${reason && ` data-dgst="${reason}"`}></template>${fallback}<!--/$-->`;
  const list = (part: string) => `<header><a href="/">Home</a></header><main><h1>All articles</h1><div>${part}</div></main>${SCRIPT}`;

  it('is where the text of the main content will be', async () => {
    for (const part of [left(), left('BAILOUT_TO_CLIENT_SIDE_RENDERING', ''), left('1234', '<p>Loading</p>')]) {
      const [words, structure] = await results(list(part));
      expect(words, part).toMatchObject({ status: 'not-measured', reason: 'needs-render' });
      expect(structure, part).toMatchObject({ status: 'not-measured', reason: 'needs-render' });
    }
  });

  it('does not excuse a page that is short with it', async () => {
    const short = (body: string) => `${body}${SCRIPT}`;
    for (const body of [
      // A banner, a message box, a menu
      short(`${left('BAILOUT_TO_CLIENT_SIDE_RENDERING', '')}<main><h1>Patents</h1><p>We hold two.</p></main>`),
      short(`<main><h1>Patents</h1><p>We hold two.</p><nav>${left()}</nav></main>`),
      // A like button, a share count, a field
      list(`<p>Read by ${left('', '')} people</p>`),
      list(`<button>${left()}</button>`),
      list(`<ul><li>${left()}</li></ul>`),
      // The server found no such page
      list(left('NEXT_HTTP_ERROR_FALLBACK;404', '')),
      list(left('NEXT_NOT_FOUND', '')),
      // Drawn on the server, or late
      list('<!--$--><p>Two</p><!--/$-->'),
      list('<!--$?--><template id="B:0"></template><!--/$-->'),
    ]) expect((await results(body))[0]!.status, body).toBe('fail');
  });

  it('says nothing beside enough text, or with no script to draw it', () => {
    const inScript = (body: string) => textIsInScript(load(page(body)));
    expect(inScript(list(`<p>${'word '.repeat(120)}</p>${left()}`))).toBe(false);
    expect(inScript(list(left()))).toBe(true);
    expect(inScript(list(left()).replace(SCRIPT, ''))).toBe(false);
  });
});

describe('a page whose body is a frame', () => {
  const tour = '<iframe src="https://tour.shop.test/show?m=1" width="100%" height="600"></iframe>';

  it('is judged on its own words, and told where the rest is', async () => {
    for (const frame of [tour, `<div><iframe data-src="https://tour.shop.test/show" src="about:blank"></iframe></div>`]) {
      const [words, ...structure] = await results(`${frame}${SCRIPT}`);
      expect(words, frame).toMatchObject({ status: 'fail', details: { wordCount: 0, recommendation: 'The page itself holds 0 words: what it shows is in an iframe from https://tour.shop.test. Add a heading and a text about it' } });
      expect(structure.map(({ status }) => status), frame).toEqual(['fail', 'fail']);
    }
  });

  it('is still a shell when nobody sees the frame, or it is of an ad or a tracker', async () => {
    const src = 'src="https://tour.shop.test/show"';
    for (const frame of [
      '<noscript><iframe src="https://www.googletagmanager.com/ns.html?id=GTM-X" height="0" width="0"></iframe></noscript>',
      `<noscript><iframe ${src}></iframe></noscript>`,
      '<iframe src="https://www.googletagmanager.com/ns.html?id=GTM-X"></iframe>',
      '<iframe src="https://ads.doubleclick.net/slot" width="300" height="250"></iframe>',
      `<iframe ${src} hidden></iframe>`,
      `<iframe ${src} aria-hidden="true"></iframe>`,
      `<iframe ${src} style="display:none"></iframe>`,
      `<iframe ${src} style="visibility:hidden"></iframe>`,
      `<div style="display:none"><iframe ${src}></iframe></div>`,
      `<iframe ${src} width="1" height="1"></iframe>`,
      `<iframe ${src} style="width:0;height:0;border:0"></iframe>`,
      '<iframe src="about:blank"></iframe>',
      '<iframe></iframe>',
    ]) expect(await statuses(`${frame}${SCRIPT}`), frame).toEqual(['not-measured', 'not-measured', 'not-measured']);
  });

  it('is still a shell with the empty root of an application beside the frame', async () => {
    expect(await statuses(`<div id="app"></div>${tour}${SCRIPT}`)).toEqual(['not-measured', 'not-measured', 'not-measured']);
  });

  it('is not said of a page with a heading of its own', async () => {
    const [words] = await results(`<h1>Our house</h1>${tour}${SCRIPT}`);
    expect(words).toMatchObject({ status: 'fail', details: { recommendation: expect.stringContaining('Expand content') } });
  });
});

describe('a page that no application writes', () => {
  const COUNTERS = '<script src="https://www.googletagmanager.com/gtag/js?id=G-X"></script><script>window.dataLayer=[];function gtag(){dataLayer.push(arguments)}</script>';
  const picture = '<img src="/opening.jpg" width="800" height="600" alt="">';

  it('fails when it is empty, whatever counts its visits, asks for consent or adds a chat', async () => {
    for (const script of [
      COUNTERS,
      '<script src="/js/jquery-3.7.1.min.js"></script>',
      '<script src="https://cdn.cookiebot.com/main.js"></script>',
      '<script src="https://widget.intercom.io/app.js"></script>',
      "<script>window.location.href = 'https://example.com'</script>",
    ]) {
      const [words, ...structure] = await results(`<div id="section-main"></div>${script}`);
      expect(words, script).toMatchObject({ status: 'fail', details: { recommendation: expect.stringContaining('its body has no text, heading, picture or frame') } });
      expect(structure.map(({ status }) => status), script).toEqual(['fail', 'fail']);
    }
  });

  it('fails when it is a picture or a map of links, and the advice says so', async () => {
    const map = '<img src="/years.png" usemap="#years"><map name="years"><area href="/2024" coords="0,0,9,9" alt="2024"></map>';
    for (const body of [picture, map, picture.replace('<img', '<img class="lazyloading"')]) {
      for (const script of ['<script src="/menu.js"></script>', SCRIPT]) {
        const [words, ...structure] = await results(`${body}${script}`);
        expect(words, body + script).toMatchObject({ status: 'fail', details: { recommendation: expect.stringContaining('what it shows is 1 picture.') } });
        expect(structure.map(({ status }) => status), body + script).toEqual(['fail', 'fail']);
      }
    }
  });

  it('fails when it has a short text beside its script', async () => {
    expect(await statuses(`<p>Opening soon</p>${SCRIPT}`)).toEqual(['fail', 'fail', 'fail']);
  });
});

describe('the advice for a page with nothing in its body', () => {
  const advice = async (body: string) => {
    const { status, score, details } = await wordCountRule.run(createTestContext(`<html><head><title>Brochure</title></head><body>${body}</body></html>`, { url: 'https://shop.test/brochure' }));
    expect({ status, score }, body).toEqual({ status: 'fail', score: 0 });
    return details?.recommendation;
  };

  it('is to write the text of a document that a script opens, or to link it', async () => {
    for (const body of [
      '<div id="box"></div><script src="/js/flipbook.min.js?v=3"></script>',
      '<div id="box"></div><script src="/lib/pdf.min.js"></script>',
      '<div class="book" source="https://shop.test/files/brochure.pdf"></div><script src="/x.js"></script>',
      "<div id=\"box\"></div><script>show('brochure.pdf')</script>",
    ]) expect(await advice(body), body).toBe('The page itself holds 0 words: what it shows is a document that a script opens. Put its text in the HTML, or a plain link to the document');
  });

  it('is to fill it or remove it where no script opens one', async () => {
    for (const body of ['', '<div></div><script src="/x.js"></script>', '<div></div><script src="/js/flipclock.min.js"></script><script>count("pdf")</script>']) {
      expect(await advice(body), body).toMatch(/Put the content there, or remove the page$/);
    }
  });
});

describe('a page that an application writes', () => {
  it('is not measured, by any of the signs', async () => {
    const none = ['not-measured', 'not-measured', 'not-measured'];
    for (const body of [
      '<div id="shell"></div><script src="https://cdn.shop.test/khaki/runtime.eb17785b.js"></script>',
      '<shop-root></shop-root><script type="module" src="/main-KCCUAHTY.js"></script>',
      '<div hidden></div><script src="/_next/static/chunks/0c0t4h3.js"></script>',
      '<script>(self.__next_f=self.__next_f||[]).push([1,"a"])</script>',
      '<noscript>Please enable JavaScript to continue.</noscript><div></div><script src="/x.js"></script>',
      `<div class="page-loader"><img src="/logo.png"></div><p>Loading...</p>${SCRIPT}`,
      `<div id="box"><div class="splash-loader"><svg width="256" height="256"></svg><p>You may need to turn off your ad blocker</p></div></div>${SCRIPT}`,
      '<div id="root"><script>start()</script></div><script src="/scripts/react-dom.production.min.js"></script>',
      `<div style="display:none"><img src="/old.png">Your browser is old</div>${SCRIPT}`,
    ]) expect(await statuses(body), body).toEqual(none);
  });
});
