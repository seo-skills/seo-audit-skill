/**
 * Social card integrity: the share image is fetched, read and judged; social
 * tags are declared once, with the right attribute; share text is not shared
 * between pages.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { createTestContext, createTestSite } from '../../testing/test-context.js';
import { readImageHeader } from './image-header.js';
import { ogImageRule } from './og-image.js';
import { ogUrlRule } from './og-url.js';
import { ogImageReachableRule } from './og-image-reachable.js';
import { socialMetaMultipleRule } from './meta-multiple.js';
import { twitterAttributeRule } from './twitter-attribute.js';
import { duplicateOgRule } from './duplicate-og.js';
import { UrlService } from '../../net/url-service.js';
import { EXTERNAL_LINKS_DISABLED } from '../../site/external-links.js';
import { avif, gif, jpeg, png, webp } from './image-fixtures.js';

const PAGE = 'https://example.com/post';
const SAME = 'https://example.com/card.png';
const OTHER = 'https://cdn.other.test/card.png';

type Answer = { body?: Uint8Array | string; status?: number; headers?: Record<string, string> };

function serve(answers: Record<string, Answer>) {
  const calls: Array<{ url: string; range?: string }> = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, range: (init?.headers as Record<string, string> | undefined)?.['Range'] });
      const answer = answers[url] ?? { status: 404 };
      return new Response((answer.body ?? null) as BodyInit | null, { status: answer.status ?? 200, headers: answer.headers ?? { 'content-type': 'image/png' } });
    })
  );
  return calls;
}

function page(head: string) {
  return createTestContext(`<html><head>${head}</head><body></body></html>`, { url: PAGE });
}

describe('a share address with its slashes missing', () => {
  const tags = (value: string) => page(`<meta property="og:title" content="T"><meta property="og:image" content="${value}"><meta property="og:url" content="${value}"><meta name="twitter:card" content="summary"><meta name="twitter:image" content="${value}">`);
  it.each([ogImageRule, ogUrlRule, twitterAttributeRule])('is not a full URL: $id', async (rule) => {
    for (const value of ['https:card.png', 'https:/example.com/card.png', 'https:///card.png']) expect((await rule.run(tags(value))).status, value).toBe('warn');
    for (const value of ['https://example.com/card.png', 'HTTP://example.com/card.png']) expect((await rule.run(tags(value))).status, value).toBe('pass');
  });
});

const og = (src: string) => `<meta property="og:image" content="${src}">`;

afterEach(() => vi.unstubAllGlobals());

describe('image headers', () => {
  it('reads the size of PNG, JPEG, GIF and the three WebP kinds', () => {
    expect(readImageHeader(png(1200, 630))).toEqual({ format: 'png', width: 1200, height: 630 });
    expect(readImageHeader(jpeg(800, 418))).toEqual({ format: 'jpeg', width: 800, height: 418 });
    expect(readImageHeader(gif(300, 157))).toEqual({ format: 'gif', width: 300, height: 157 });
    expect(readImageHeader(webp('VP8 ', 1200, 630))).toEqual({ format: 'webp', width: 1200, height: 630 });
    expect(readImageHeader(webp('VP8L', 1201, 631))).toEqual({ format: 'webp', width: 1201, height: 631 });
    expect(readImageHeader(webp('VP8X', 4000, 2094))).toEqual({ format: 'webp', width: 4000, height: 2094 });
  });

  it('knows AVIF and SVG without reading their size', () => {
    expect(readImageHeader(avif())).toEqual({ format: 'avif' });
    expect(readImageHeader(new TextEncoder().encode('<?xml version="1.0"?><svg width="10"></svg>'))).toEqual({ format: 'svg' });
    expect(readImageHeader(new TextEncoder().encode('<!doctype html><html>'))).toEqual({ format: 'unknown' });
  });
});

describe('social-og-image-reachable', () => {
  it('passes a 1200×630 PNG, read from a 64 KB range', async () => {
    const calls = serve({ [SAME]: { body: png(1200, 630) } });
    const result = await ogImageReachableRule.run(page(og(SAME)));
    expect(result.status).toBe('pass');
    expect(calls[0].range).toBe('bytes=0-65535');
  });

  it('fails an image that is gone', async () => {
    serve({});
    const result = await ogImageReachableRule.run(page(og(SAME)));
    expect(result.status).toBe('fail');
    expect(result.message).toContain('HTTP 404');
  });

  it('fails an HTML page served as the image', async () => {
    serve({ [SAME]: { body: '<!doctype html><html></html>', headers: { 'content-type': 'text/html' } } });
    const result = await ogImageReachableRule.run(page(og(SAME)));
    expect(result.status).toBe('fail');
    expect(result.message).toContain('not an image');
  });

  it('says an image is gone when only the answer to a range hides it', async () => {
    const answers = (whole: Answer) => {
      const calls: Array<string | undefined> = [];
      vi.stubGlobal('fetch', vi.fn(async (_: unknown, init?: RequestInit) => {
        const range = (init?.headers as Record<string, string>)['Range'];
        calls.push(range);
        const answer = range ? { status: 206, body: '<!doctype html>', headers: { 'content-type': 'text/html', 'content-range': 'bytes 0-14/15' } } : whole;
        return new Response((answer.body ?? null) as BodyInit | null, { status: answer.status ?? 200, headers: answer.headers ?? {} });
      }));
      return calls;
    };
    const calls = answers({ status: 404 });
    expect((await ogImageReachableRule.run(page(og(SAME)))).message).toBe(`og:image ${SAME} cannot be loaded (HTTP 404)`);
    expect(calls).toEqual(['bytes=0-65535', undefined]);
    answers({ headers: { 'content-type': 'text/html' } });
    expect((await ogImageReachableRule.run(page(og(SAME)))).message).toContain('is not an image (served as text/html)');
    // No use for a second answer that says nothing
    answers({ status: 429, headers: { 'retry-after': '0' } });
    expect((await ogImageReachableRule.run(page(og(SAME)))).message).toContain('is not an image (served as text/html)');
  });

  it('asks once for a part that is an image', async () => {
    const calls = serve({ [SAME]: { status: 206, body: png(1200, 630), headers: { 'content-type': 'image/png' } } });
    expect((await ogImageReachableRule.run(page(og(SAME)))).status).toBe('pass');
    expect(calls).toHaveLength(1);
  });

  it('fails an empty file, and not one whose header it cannot read', async () => {
    serve({ [SAME]: { body: new Uint8Array(0), headers: { 'content-type': 'image/png', 'content-length': '0' } } });
    expect(await ogImageReachableRule.run(page(og(SAME)))).toMatchObject({ status: 'fail', message: `og:image ${SAME} is an empty file (0 bytes)` });
    serve({ [SAME]: { body: 'some other format', headers: { 'content-type': 'image/x-new' } } });
    expect((await ogImageReachableRule.run(page(og(SAME)))).status).toBe('pass');
  });

  it('says what platforms do with a small image', async () => {
    const said = async (width: number, height: number, tag = og(SAME)) => {
      serve({ [SAME]: { body: png(width, height) } });
      const { status, message } = await ogImageReachableRule.run(page(tag));
      expect(status).toBe('fail');
      return message;
    };
    expect(await said(540, 540)).toContain('is 540×540; under 600×315 Facebook shows a small picture instead of the large card (its minimum is 200×200)');
    expect(await said(200, 199)).toContain('is 200×199; Facebook takes no image under 200×200');
    expect(await said(400, 210, `<meta name="twitter:image" content="${SAME}">`)).not.toContain('Facebook');
    expect(await said(100, 100, `<meta name="twitter:card" content="summary"><meta name="twitter:image" content="${SAME}">`)).toContain('the minimum is 144×144');
  });

  it('reads a 6 MB image size from the Content-Range total of a 206', async () => {
    serve({ [SAME]: { status: 206, body: png(1200, 630), headers: { 'content-type': 'image/png', 'content-range': 'bytes 0-65535/6291456' } } });
    const result = await ogImageReachableRule.run(page(og(SAME)));
    expect(result.status).toBe('fail');
    expect(result.message).toContain('6.0 MB');
  });

  it('checks status, type and size of an AVIF it cannot measure', async () => {
    serve({ [SAME]: { body: avif(), headers: { 'content-type': 'image/avif', 'content-length': '40000' } } });
    const result = await ogImageReachableRule.run(page(og(SAME)));
    expect(result.status).toBe('pass');
    expect(result.details?.images).toEqual([expect.objectContaining({ format: 'avif', bytes: 40000 })]);
  });

  it('passes a card-shaped image 1200 wide, though a little under 630 high (css-tricks.com)', async () => {
    for (const height of [628, 600]) {
      serve({ [SAME]: { body: png(1200, height) } });
      expect((await ogImageReachableRule.run(page(og(SAME)))).status, String(height)).toBe('pass');
    }
    serve({ [SAME]: { body: png(1100, 576) } });
    expect((await ogImageReachableRule.run(page(og(SAME)))).message).toContain('displays sharply');
    serve({ [SAME]: { body: png(1200, 400) } });
    expect((await ogImageReachableRule.run(page(og(SAME)))).message).toContain('cards crop');
  });

  it('fails an image under 600×315 and warns one under 1200×630', async () => {
    serve({ [SAME]: { body: png(400, 210) }, 'https://example.com/mid.png': { body: png(1000, 523) } });
    expect((await ogImageReachableRule.run(page(og(SAME)))).status).toBe('fail');
    expect((await ogImageReachableRule.run(page(og('https://example.com/mid.png')))).status).toBe('warn');
  });

  it('warns a ratio far from 1.91:1', async () => {
    serve({ [SAME]: { body: png(1200, 1200) } });
    const result = await ogImageReachableRule.run(page(og(SAME)));
    expect(result.status).toBe('warn');
    expect(result.message).toContain('1.91:1');
  });

  it('judges a summary card image as a square, and checks twitter:image alone', async () => {
    serve({ [SAME]: { body: png(400, 400) } });
    const result = await ogImageReachableRule.run(
      page(`<meta name="twitter:card" content="summary"><meta name="twitter:image" content="${SAME}">`)
    );
    expect(result.status).toBe('pass');
  });

  it('fails a broken image on another host, and cannot verify a refused one', async () => {
    serve({ [OTHER]: { status: 403 } });
    expect((await ogImageReachableRule.run(page(og(OTHER))))).toMatchObject({ status: 'not-measured', reason: 'could-not-verify' });
    serve({});
    expect((await ogImageReachableRule.run(page(og(OTHER)))).status).toBe('fail');
  });

  it('does not request an image on another host when external requests are off', async () => {
    const calls = serve({ [OTHER]: { body: png(1200, 630) } });
    const context = page(og(OTHER));
    context.externalLinks = EXTERNAL_LINKS_DISABLED;
    expect(await ogImageReachableRule.run(context)).toMatchObject({ status: 'not-measured', reason: 'disabled' });
    expect(calls).toHaveLength(0);
  });

  it('makes one request when 100 pages of a run share the image', async () => {
    const calls = serve({ [SAME]: { body: png(1200, 630) } });
    const urls = new UrlService({ siteUrl: PAGE });
    for (let i = 0; i < 100; i++) {
      const context = createTestContext(`<html><head>${og(SAME)}</head></html>`, { url: `https://example.com/p${i}` });
      context.urls = urls;
      await ogImageReachableRule.run(context);
    }
    expect(calls).toHaveLength(1);
  });

  it('is not measured without a share image', async () => {
    expect((await ogImageReachableRule.run(page('')))).toMatchObject({ status: 'not-measured', reason: 'not-applicable' });
  });
});

describe('social-meta-multiple', () => {
  it('says that <head> has no tags, not the page, when they are in <body>', async () => {
    const context = createTestContext('<html><head></head><body><div></div><meta property="og:title" content="A"><meta name="twitter:card" content="summary"></body></html>', { url: PAGE });
    expect((await socialMetaMultipleRule.run(context)).message).toBe('No Open Graph or Twitter tags in <head>');
    expect((await twitterAttributeRule.run(context)).message).toBe('No Twitter card tags in <head>');
  });

  it('warns about a property declared twice with different values', async () => {
    const result = await socialMetaMultipleRule.run(
      page('<meta property="og:title" content="A"><meta property="og:title" content="B">')
    );
    expect(result.status).toBe('warn');
    expect(result.message).toContain('og:title');
  });

  it('allows the arrays the protocol defines', async () => {
    const result = await socialMetaMultipleRule.run(
      page(`${og('/a.png')}${og('/b.png')}<meta property="og:image:width" content="1"><meta property="og:image:width" content="2"><meta property="og:locale:alternate" content="de_DE"><meta property="og:locale:alternate" content="fr_FR">`)
    );
    expect(result.status).toBe('pass');
  });
});

describe('social-twitter-attribute', () => {
  it('warns about twitter:* declared with property=', async () => {
    const result = await twitterAttributeRule.run(page('<meta property="twitter:card" content="summary">'));
    expect(result.status).toBe('warn');
  });

  it('passes name=, and is not measured without Twitter tags', async () => {
    expect((await twitterAttributeRule.run(page('<meta name="twitter:card" content="summary">'))).status).toBe('pass');
    expect((await twitterAttributeRule.run(page(''))).status).toBe('not-measured');
  });

  it('warns on a twitter:image that is not a full URL, and says where it resolves', async () => {
    const result = await twitterAttributeRule.run(page('<meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="/img/card.png">'));
    expect(result.status).toBe('warn');
    expect(result.message).toBe('twitter:image "/img/card.png" is not a full URL');
    expect(result.details?.resolvesTo).toBe('https://example.com/img/card.png');
  });

  it("resolves a relative twitter:image against the page's base URL", async () => {
    const context = createTestContext(
      '<html><head><meta name="twitter:card" content="summary"><meta name="twitter:image" content="card.png"></head><body></body></html>',
      { url: 'https://example.com/old', finalUrl: 'https://example.com/news/item', baseUrl: 'https://cdn.example.com/assets/' }
    );
    expect((await twitterAttributeRule.run(context)).details?.resolvesTo).toBe('https://cdn.example.com/assets/card.png');
  });

  it('accepts a full twitter:image URL, and reports both problems together', async () => {
    expect((await twitterAttributeRule.run(page('<meta name="twitter:image" content="https://cdn.example.com/card.png">'))).status).toBe('pass');
    const both = await twitterAttributeRule.run(page('<meta property="twitter:image" content="card.png">'));
    expect(both.status).toBe('warn');
    expect(both.message).toBe('twitter:image declared with property= instead of name=; twitter:image "card.png" is not a full URL');
  });
});

describe('social-duplicate-og', () => {
  it('warns when another page shares the og:title, and not across ineligible pages', async () => {
    const html = (title: string, extra = '') =>
      `<html><head><title>${title}</title><meta property="og:title" content="Same share title">${extra}</head><body></body></html>`;
    const { contexts } = await createTestSite([
      { url: 'https://example.com/a', html: html('A') },
      { url: 'https://example.com/b', html: html('B') },
      { url: 'https://example.com/c', html: html('C', '<meta name="robots" content="noindex">') },
    ]);
    const a = await duplicateOgRule.run(contexts.get('https://example.com/a')!);
    expect(a.status).toBe('warn');
    expect(a.details?.sameTitleUrls).toEqual(['https://example.com/b']);
    expect((await duplicateOgRule.run(contexts.get('https://example.com/c')!)).status).toBe('not-measured');
  });

  it('is not measured on a single page', async () => {
    expect((await duplicateOgRule.run(page('<meta property="og:title" content="x">'))).status).toBe('not-measured');
  });

  it('compares twitter:title and twitter:description too, each only where declared', async () => {
    const html = (title: string, head: string) => `<html><head><title>${title}</title>${head}</head><body></body></html>`;
    const shared = '<meta name="twitter:title" content="Same card title"><meta name="twitter:description" content="Same card text">';
    const { contexts } = await createTestSite([
      { url: 'https://example.com/a', html: html('A', `<meta property="og:title" content="A share">${shared}`) },
      { url: 'https://example.com/b', html: html('B', `<meta property="og:title" content="B share">${shared}`) },
      { url: 'https://example.com/c', html: html('C', '<meta name="twitter:title" content="C card">') },
    ]);
    const a = await duplicateOgRule.run(contexts.get('https://example.com/a')!);
    expect(a.status).toBe('warn');
    expect(a.message).toBe('twitter:title is shared with 1 other page; twitter:description is shared with 1 other page');
    expect(a.details?.sameTwitterTitleUrls).toEqual(['https://example.com/b']);
    expect(a.details?.sameTwitterDescriptionUrls).toEqual(['https://example.com/b']);
    expect(a.details?.sameTitleUrls).toBeUndefined();

    const c = await duplicateOgRule.run(contexts.get('https://example.com/c')!);
    expect(c.status).toBe('pass');
    expect(c.message).toBe('twitter:title is unique across the crawl');
  });

  it('does not repeat a twitter:title that mirrors a shared og:title, unless it names another page', async () => {
    const html = (title: string, og: string, card: string) =>
      `<html><head><title>${title}</title><meta property="og:title" content="${og}"><meta name="twitter:title" content="${card}"></head><body></body></html>`;
    const { contexts } = await createTestSite([
      { url: 'https://example.com/a', html: html('A', 'Same share title', 'Same share title') },
      { url: 'https://example.com/b', html: html('B', 'Same share title', 'Same share title') },
    ]);
    const a = await duplicateOgRule.run(contexts.get('https://example.com/a')!);
    expect(a.message).toBe('og:title is shared with 1 other page');
    expect(a.details?.sameTitleUrls).toEqual(['https://example.com/b']);
    expect(a.details?.sameTwitterTitleUrls).toBeUndefined();

    // A third page shares only the card title: that is news, so it is named
    const third = await createTestSite([
      { url: 'https://example.com/a', html: html('A', 'Same share title', 'Same share title') },
      { url: 'https://example.com/b', html: html('B', 'Same share title', 'Same share title') },
      { url: 'https://example.com/d', html: html('D', 'Its own share title', 'Same share title') },
    ]);
    const withD = await duplicateOgRule.run(third.contexts.get('https://example.com/a')!);
    expect(withD.message).toBe('og:title is shared with 1 other page; twitter:title is shared with 2 other pages');
    expect(withD.details?.sameTwitterTitleUrls).toEqual(['https://example.com/b', 'https://example.com/d']);
  });

  it('is not measured on a crawled page with no share title or description', async () => {
    const { contexts } = await createTestSite([
      { url: 'https://example.com/a', html: '<html><head><title>A</title></head><body></body></html>' },
      { url: 'https://example.com/b', html: '<html><head><title>B</title></head><body></body></html>' },
    ]);
    const a = await duplicateOgRule.run(contexts.get('https://example.com/a')!);
    expect(a).toMatchObject({ status: 'not-measured', reason: 'not-applicable' });
  });
});
