import { describe, expect, it } from 'vitest';
import * as cheerio from 'cheerio';
import { createAuditContext } from '../../crawler/fetcher.js';
import { dimensionsRule } from './dimensions.js';

const judge = async (css: string, body: string) => {
  const html = `<html><head><style>${css}</style></head><body>${body}</body></html>`;
  return (await dimensionsRule.run(createAuditContext('https://example.com/', { html, $: cheerio.load(html), headers: {}, statusCode: 200, responseTime: 1 } as Parameters<typeof createAuditContext>[1]))).status;
};
const IN_BOX = '<div class="box"><a href="/p"><img src="/a.jpg"></a></div>';

describe('a box of known size that cuts off what is larger', () => {
  it.each([
    '.box{position:relative;aspect-ratio:354/425;overflow:hidden}',
    '.box{height:200px;overflow:hidden}',
    '.box{width:50%;aspect-ratio:1;overflow:clip;display:inline-block}',
  ])('%s holds the place of its image', async (css) => {
    expect(await judge(css, IN_BOX)).toBe('pass');
  });

  it.each([
    ['one that grows with its content', '.box{aspect-ratio:354/425}', IN_BOX],
    ['one without a height', '.box{overflow:hidden}', IN_BOX],
    ['one that is so on wide screens only', '@media (min-width:900px){.box{aspect-ratio:1;overflow:hidden}}', IN_BOX],
    ['one as wide as its image', '.box{height:200px;overflow:hidden;display:inline-block}', IN_BOX],
    ['one in a row that shares out its width', '.row{display:flex}.box{height:200px;overflow:hidden}', `<div class="row">${IN_BOX}</div>`],
    ['one with text the image pushes', '.box{height:200px;overflow:hidden}', '<div class="box"><img src="/a.jpg"><p>Price</p></div>'],
    ['one with a second image', '.box{height:200px;overflow:hidden}', '<div class="box"><img src="/a.jpg"><img src="/b.jpg"></div>'],
  ])('%s holds nothing', async (_, css, body) => {
    expect(await judge(css, body)).toBe('warn');
  });
});
