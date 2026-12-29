import * as cheerio from 'cheerio';
import { describe, expect, it } from 'vitest';
import { createTestContext } from '../testing/test-context.js';
import { ariaLabelsRule } from '../rules/a11y/aria-labels.js';
import { emptyHeadingRule } from '../rules/a11y/empty-heading.js';
import { withStreamedParts } from './streamed.js';

const RUNTIME = '<script>$RC=function(b,c){};$RS=function(a,b){}</script>';
const page = (part: string, script = '<script>$RC("B:0","S:0")</script>', loading = '<div><h2></h2></div>'): string =>
  `<html><body><main><!--$?--><template id="B:0"></template>${loading}<!--/$--></main><footer><p>Footer</p></footer>${RUNTIME}<div hidden id="S:0">${part}</div>${script}</body></html>`;

describe('withStreamedParts', () => {
  it('puts a part where its script does, instead of the loading markup, and leaves the document alone', () => {
    const $ = cheerio.load(page('<h1>Kettles</h1>', undefined, '<!--$--><i>a</i><!--/$--><p>Loading</p>'));
    const before = $.html();
    const placed = withStreamedParts($);
    expect(placed('main').html()).toBe('<!--$?--><h1>Kettles</h1><!--/$-->');
    expect(placed('[hidden]').length).toBe(0);
    expect($.html()).toBe(before);
  });

  it('fills a gap in a part', () => {
    const $ = cheerio.load(
      page('<h1>Kettles</h1><template id="P:1"></template>', '<div hidden id="S:1"><p>Steel</p></div><script>$RS("S:1","P:1")</script><script>$RC("B:0","S:0")</script>')
    );
    expect(withStreamedParts($)('main').text()).toBe('KettlesSteel');
  });

  it.each([
    ['no script places the part', page('<h1>Kettles</h1>', '')],
    ['nothing was streamed', '<html><body><div hidden><h1>Kettles</h1></div></body></html>'],
  ])('returns the page itself where %s', (_, html) => {
    const $ = cheerio.load(html);
    expect(withStreamedParts($)).toBe($);
  });
});

describe('checks of what is on the page, in a streamed part', () => {
  const run = async (rule: typeof emptyHeadingRule, html: string) => rule.run(createTestContext(html));

  it('report an empty heading and a link without a name', async () => {
    const html = page('<h2>Kettles</h2><h3>&nbsp;<br></h3><a href="/kettle"><img src="/kettle.jpg" alt=""></a>');
    expect(await run(emptyHeadingRule, html)).toMatchObject({ status: 'fail', message: '1 empty heading found', details: { total: 2 } });
    expect((await run(ariaLabelsRule, html)).status).toBe('warn');
  });

  it('pass a sound one, whatever the loading markup was', async () => {
    const html = page('<h2>Kettles</h2><a href="/kettle">Steel kettle</a>', undefined, '<h2></h2><a href="/"></a>');
    expect((await run(emptyHeadingRule, html)).status).toBe('pass');
    expect((await run(ariaLabelsRule, html)).status).toBe('pass');
  });

  it('still leave out what stays hidden', async () => {
    const html = page('<div hidden><h3></h3><a href="/kettle"></a></div><h2>Kettles</h2>');
    expect((await run(emptyHeadingRule, html)).status).toBe('pass');
    expect((await run(ariaLabelsRule, html)).status).toBe('pass');
    expect((await run(emptyHeadingRule, page('<h3></h3>', '', '')))).toMatchObject({ status: 'pass', message: 'No headings on the page' });
  });
});
