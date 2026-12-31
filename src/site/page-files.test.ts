import { load } from 'cheerio';
import { describe, expect, it } from 'vitest';
import type { AssetInfo, ImageInfo } from '../types.js';
import { linkedFiles, pageFiles } from './page-files.js';

const files = (html: string, base = 'https://shop.test/a/') => linkedFiles(load(html), base).map(({ url, kind }) => [kind, url]);

describe('the scripts and stylesheets a document names', () => {
  it('are the ones a browser loads, each once, in the order of the page', () => {
    expect(
      files(`<head><link rel="stylesheet" href="/site.css#x"><link rel="alternate stylesheet" type="text/css; charset=utf-8" href="print.css">
        <script src="app.js"></script><script type="module" src="//cdn.other.test/m.js"></script><script type="text/javascript" src="app.js#again"></script></head>`)
    ).toEqual([
      ['style', 'https://shop.test/site.css'], ['style', 'https://shop.test/a/print.css'], ['script', 'https://shop.test/a/app.js'], ['script', 'https://cdn.other.test/m.js'],
    ]);
  });

  it('are not data blocks, other links, templates, or addresses that are no web address', () => {
    expect(
      files(`<script type="text/plain" src="/held-back.js"></script><script type="application/json" src="/data.json"></script><script>inline()</script><script src=" "></script>
        <link rel="preload" as="style" href="/later.css"><link rel="stylesheet" type="text/less" href="/x.less"><link rel="stylesheet" href="data:text/css,a{}">
        <template><script src="/in-template.js"></script></template><script src="http://["></script>`)
    ).toEqual([]);
  });
});

it('a page uses its images, what its HTML names and what a browser loaded, each once', () => {
  const asset = (url: string, resourceType: string, more: Partial<AssetInfo> = {}): AssetInfo => ({ url, resourceType, statusCode: 200, headers: {}, redirectChain: [], redirectLoop: false, ...more });
  const image = (src: string, loaded?: string[]) => ({ src, ...(loaded && { loaded }) }) as ImageInfo;
  expect(
    pageFiles({
      images: [image('https://shop.test/a.png', ['https://shop.test/a-2x.png']), image('data:image/png;base64,AA')],
      files: [{ url: 'https://shop.test/app.js', kind: 'script' }],
      assets: [
        asset('https://shop.test/app.js', 'script'), asset('https://shop.test/a.png', 'image'), asset('https://shop.test/bg.webp', 'image'), asset('https://shop.test/font.woff2', 'font'),
        // Known by the address asked for, not the one it ended at
        asset('https://shop.test/v2.css', 'stylesheet', { redirectChain: [{ url: 'https://shop.test/v1.css', statusCode: 301 }] }),
      ],
    }).map(({ url, kind, rendered }) => [url.replace('https://shop.test/', ''), kind, rendered ?? false])
  ).toEqual([['a.png', 'image', false], ['a-2x.png', 'image', false], ['app.js', 'script', false], ['bg.webp', 'image', true], ['v1.css', 'style', true]]);
});
