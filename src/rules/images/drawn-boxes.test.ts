/** What is not on the screen neither moves the page nor makes it wider */
import { describe, expect, it } from 'vitest';
import type { AuditContext, ImageInfo } from '../../types.js';
import { createTestContext } from '../../testing/test-context.js';
import { extractImages } from '../../crawler/fetcher.js';
import { horizontalScrollRule } from '../mobile/horizontal-scroll.js';
import { dimensionsRule } from './dimensions.js';

function contextOf(html: string): AuditContext {
  const context = createTestContext(html);
  const images: ImageInfo[] = extractImages(context.$, context.url);
  return { ...context, images };
}

const pair = (media: string) =>
  `<html><head><meta name="viewport" content="width=device-width, initial-scale=1"><style media="${media}">#wide{display:block}@media (max-width:600px){#wide{display:none}}</style></head><body><div id="wide"><div style="width:700px">Chart</div></div></body></html>`;

describe('mobile-horizontal-scroll', () => {
  it.each(['', 'screen', 'screen,print', 'print, screen'])('leaves out what the page takes off a phone, in <style media="%s">', async (media) => {
    expect((await horizontalScrollRule.run(contextOf(pair(media)))).status).toBe('not-measured');
  });

  it('reports what a phone does show', async () => {
    expect((await horizontalScrollRule.run(contextOf(pair('print')))).status).toBe('warn');
    expect((await horizontalScrollRule.run(contextOf(pair('screen').replace('max-width', 'min-width')))).status).toBe('warn');
  });
});

describe('images-dimensions', () => {
  it('reads rules for the screen and for paper alike', async () => {
    const page = (media: string) => contextOf(`<style media="${media}">.a{width:10px;height:10px}</style><body><img class="a" src="/a.jpg"></body>`);
    expect((await dimensionsRule.run(page('screen,print'))).status).toBe('pass');
    expect((await dimensionsRule.run(page('print, screen'))).status).toBe('pass');
    expect((await dimensionsRule.run(page('print'))).status).toBe('warn');
  });

  it('reads an @media list the same way', async () => {
    const page = (query: string) => contextOf(`<style>@media ${query}{.a{width:10px;height:10px}}</style><body><img class="a" src="/a.jpg"></body>`);
    expect((await dimensionsRule.run(page('print, screen'))).status).toBe('pass');
    expect((await dimensionsRule.run(page('print'))).status).toBe('warn');
  });

  it.each(['video', 'audio', 'object'])('asks nothing of the fallback inside <%s>', async (tag) => {
    const result = await dimensionsRule.run(contextOf(`<body><${tag}><img src="/poster.jpg"></${tag}></body>`));
    expect(result.status).toBe('pass');
    expect(result.details?.neverShown).toBe(1);
  });

  it('judges the same file where it is an image of the page', async () => {
    expect((await dimensionsRule.run(contextOf('<body><video><img src="/poster.jpg"></video><img src="/poster.jpg"></body>'))).status).toBe('warn');
  });
});
