/**
 * Image delivery sizing: the rule's arithmetic on probe results, and the
 * probe itself in a real browser.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync } from 'node:fs';
import { deflateSync, crc32 } from 'node:zlib';
import { chromium } from 'playwright';
import { createTestContext } from '../../testing/test-context.js';
import { oversizedDeliveryRule } from './oversized-delivery.js';
import { Auditor } from '../../audit/auditor.js';
import { UrlService, type StatusCache } from '../../net/url-service.js';
import { checkImages } from '../../site/image-checks.js';
import type { AssetInfo, SiteContext } from '../../types.js';
import { avif, jpeg, png } from '../social/image-fixtures.js';

const asset = (url: string, bytes: number) => ({ url, resourceType: 'image', headers: { 'content-length': String(bytes) } }) as unknown as AssetInfo;

function page(entries: unknown[], assets: AssetInfo[] = []) {
  const context = createTestContext('<html></html>', { url: 'https://example.com/' });
  context.renderedHtml = '<html></html>';
  context.probes = { imageSizing: entries };
  context.assets = assets;
  return context;
}

describe('images-oversized-delivery', () => {
  it('fails a 2000 px image shown at 200 px, with the estimated waste', async () => {
    const big = 'https://example.com/big.jpg';
    const result = await oversizedDeliveryRule.run(
      page([{ src: big, naturalWidth: 2000, naturalHeight: 2000, width: 200, height: 200 }], [asset(big, 500 * 1024)])
    );
    expect(result.status).toBe('fail');
    // 500 KiB x (1 - (200x200x4) / (2000x2000)) = 480 KiB
    expect(result.details?.totalWasteBytes).toBe(480 * 1024);
  });

  it('passes an image no larger than twice its box', async () => {
    const right = 'https://example.com/right.jpg';
    const result = await oversizedDeliveryRule.run(
      page([{ src: right, naturalWidth: 400, naturalHeight: 400, width: 200, height: 200 }], [asset(right, 80 * 1024)])
    );
    expect(result.status).toBe('pass');
  });

  it('warns below 200 KiB of total waste, and ignores waste under 4 KiB', async () => {
    const mid = 'https://example.com/mid.jpg';
    const tiny = 'https://example.com/tiny.png';
    const result = await oversizedDeliveryRule.run(
      page(
        [
          { src: mid, naturalWidth: 1600, naturalHeight: 1600, width: 400, height: 400 },
          { src: tiny, naturalWidth: 64, naturalHeight: 64, width: 16, height: 16 },
        ],
        [asset(mid, 100 * 1024), asset(tiny, 2 * 1024)]
      )
    );
    expect(result.status).toBe('warn');
    expect(result.details?.oversizedCount).toBe(1);
  });

  it('needs the whole image at the size that fills the box, when object-fit cuts the rest off', async () => {
    const texture = 'https://example.com/texture.webp';
    const judge = (naturalWidth: number, naturalHeight: number) =>
      oversizedDeliveryRule.run(page([{ src: texture, naturalWidth, naturalHeight, width: 400, height: 100, fit: 'cover' }], [asset(texture, 100 * 1024)]));
    // Sharp at 800x800, a quarter of its pixels; the box alone would say 800x200
    expect((await judge(1600, 1600)).details?.totalWasteBytes).toBe(75 * 1024);
    // As tall as the box needs at 2x, however much of its width is cut off
    expect((await judge(3000, 200)).status).toBe('pass');
  });

  it('judges a resource by the largest box it is shown in', async () => {
    const hero = 'https://example.com/hero.jpg';
    const result = await oversizedDeliveryRule.run(
      page(
        [
          { src: hero, naturalWidth: 1600, naturalHeight: 800, width: 100, height: 50 },
          { src: hero, naturalWidth: 1600, naturalHeight: 800, width: 800, height: 400 },
        ],
        [asset(hero, 300 * 1024)]
      )
    );
    expect(result.status).toBe('pass');
  });

  it('comes to the same result with a warm link cache as with a cold one, for the request the image check made', async () => {
    const big = 'https://cdn.test/big.jpg';
    const requests: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init?: RequestInit) => {
      requests.push(`${init?.method} ${String(input)}`);
      return new Response(null, { status: 200, headers: { 'content-length': String(500 * 1024) } });
    }));
    try {
      const kept = new Map<string, NonNullable<ReturnType<StatusCache['get']>>>();
      const cache: StatusCache = { get: (url) => kept.get(url) ?? null, set: (url, statusCode, _error, finalUrl) => void kept.set(url, { statusCode, isValid: true, ...(finalUrl && { finalUrl }) }) };
      const judge = async (checked: boolean) => {
        requests.length = 0;
        const context = page([{ src: big, naturalWidth: 2000, naturalHeight: 2000, width: 200, height: 200 }]);
        context.urls = new UrlService({ siteUrl: 'https://example.com/', cache });
        if (checked) await checkImages(context.urls, [{ images: [{ src: big }] }], { maxPerPage: 200, maxUrls: 10, budgetMs: 1000 });
        return { result: await oversizedDeliveryRule.run(context), requests: [...requests] };
      };
      const cold = await judge(false);
      expect(cold.result).toMatchObject({ status: 'fail', details: { totalWasteBytes: 480 * 1024 } });
      expect(kept.size).toBe(1);
      // One HEAD each time, also when the run's image check asked first
      for (const checked of [false, true]) expect(await judge(checked)).toEqual(cold);
      expect(cold.requests).toEqual([`HEAD ${big}`]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  describe('images the render had not loaded', () => {
    const shown = { src: 'https://example.com/top.jpg', naturalWidth: 400, naturalHeight: 400, width: 200, height: 200 };
    const box = { width: 112, height: 63 };
    const at = (name: string) => `https://example.com/${name}`;

    /** Runs the rule on a page with one loaded image, answering for the files of the others */
    async function judge(notLoaded: Array<{ src?: string; width: number; height: number }>, files: Record<string, Uint8Array<ArrayBuffer>> = {}, { inCrawl = false, images = [shown], saysLength = true } = {}) {
      const gets: string[] = [];
      vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init?: RequestInit) => {
        const file = files[new URL(String(input)).pathname.slice(1)];
        if (init?.method === 'GET') gets.push(String(input));
        if (!file) return new Response(null, { status: 404 });
        const headers = { ...(saysLength && { 'content-length': String(150 * 1024) }), 'content-type': 'image/png' };
        return new Response(init?.method === 'GET' ? file : null, { status: 200, headers });
      }));
      try {
        const context = page([], [asset(shown.src, 80 * 1024)]);
        context.probes = { imageSizing: { images, notLoaded, notLoadedCount: notLoaded.length } };
        context.urls = new UrlService({ siteUrl: 'https://example.com/' });
        if (inCrawl) context.site = {} as SiteContext;
        return { result: await oversizedDeliveryRule.run(context), gets };
      } finally {
        vi.unstubAllGlobals();
      }
    }

    it('are judged on one page by the size in the header of their file, for one request each', async () => {
      const lazy = { src: at('lazy.png'), ...box };
      const { result, gets } = await judge([lazy, lazy, { src: at('photo.jpg'), ...box }], { 'lazy.png': png(1200, 675), 'photo.jpg': jpeg(224, 126) });
      expect(result.status).toBe('warn');
      expect(result.details).toMatchObject({ imagesChecked: 3, notLoadedCount: 3, notLoadedNotJudged: 0, oversizedCount: 1, oversized: [{ url: lazy.src, natural: '1200×675', displayed: '112×63' }] });
      expect(result.message).not.toContain('not judged');
      expect(gets.sort()).toEqual([lazy.src, at('photo.jpg')]);
    });

    it('are said not to be judged when their file, their box or their size is not known', async () => {
      const { result, gets } = await judge([box, { src: at('unsized.png'), width: 0, height: 0 }, { src: at('new.avif'), ...box }, { src: at('gone.png'), ...box }], { 'new.avif': avif() });
      expect(result.status).toBe('pass');
      expect(result.message).toBe('1 image is served at about the size it is shown; 4 images had not loaded when the page was read and were not judged');
      expect(result.details).toMatchObject({ imagesChecked: 1, notLoadedCount: 4, notLoadedNotJudged: 4 });
      expect(gets.sort()).toEqual([at('gone.png'), at('new.avif')]);
    });

    it('are weighed by the file itself when the server gives no length', async () => {
      const file = new Uint8Array(30 * 1024);
      file.set(png(1200, 675));
      const { result } = await judge([{ src: at('lazy.png'), ...box }], { 'lazy.png': file }, { saysLength: false });
      expect(result.status).toBe('warn');
      expect(result.details).toMatchObject({ oversizedCount: 1, oversized: [{ url: at('lazy.png'), bytes: 30 * 1024 }] });
    });

    it('cost a crawl no request, and are counted there', async () => {
      const { result, gets } = await judge([{ src: at('lazy.png'), ...box }], { 'lazy.png': png(1200, 675) }, { inCrawl: true });
      expect(result.message).toContain('1 image had not loaded when the page was read and was not judged');
      expect(gets).toEqual([]);
    });

    it('are asked for up to 20 files a page', async () => {
      const many = Array.from({ length: 25 }, (_, i) => ({ src: at(`${i}.png`), ...box }));
      const { result, gets } = await judge(many, Object.fromEntries(many.map((_, i) => [`${i}.png`, png(1200, 675)])));
      expect(gets).toHaveLength(20);
      expect(result.details).toMatchObject({ oversizedCount: 20, notLoadedNotJudged: 5 });
    });

    it('get the pixels a side that follows the file needs', async () => {
      // 112 px wide with height auto: a tall file is shown 112x224, sharp at 224x448
      const { result } = await judge([{ src: at('tall.png'), ...box }], { 'tall.png': png(224, 448) });
      expect(result.status).toBe('pass');
      // A JPEG may be shown on its side, which its size does not say
      const turned = await judge([{ src: at('turned.jpg'), width: 126, height: 224 }], { 'turned.jpg': jpeg(448, 252) });
      expect(turned.result.status).toBe('pass');
    });

    it('make no pass of a page where nothing had loaded', async () => {
      const { result } = await judge([box, box], {}, { images: [] });
      expect(result).toMatchObject({ status: 'not-measured', reason: 'could-not-verify', message: 'None of the 2 images on this page had loaded when it was read' });
    });
  });

  it('does not say that a larger image is about the right size when the server gives no length', async () => {
    const big = { src: 'https://example.com/big.jpg', naturalWidth: 2000, naturalHeight: 2000, width: 200, height: 200 };
    const fits = { src: 'https://example.com/fits.jpg', naturalWidth: 400, naturalHeight: 400, width: 200, height: 200 };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 200 })));
    try {
      const note = '1 image has more pixels than the page needs, but the server did not say how large the file is';
      expect(await oversizedDeliveryRule.run(page([big, fits]))).toMatchObject({ status: 'pass', message: `1 image is served at about the size it is shown; ${note}`, details: { sizeUnknown: 1 } });
      expect(await oversizedDeliveryRule.run(page([big]))).toMatchObject({ status: 'not-measured', reason: 'could-not-verify', message: `No image could be judged; ${note}` });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('is not measured when the probe did not run', async () => {
    const context = page([]);
    delete context.probes;
    expect(await oversizedDeliveryRule.run(context)).toMatchObject({ status: 'not-measured', reason: 'probe-failed' });
  });
});

/** A decodable greyscale PNG of random pixels, so it compresses badly like a photo */
function noisePng(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, 'ascii');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, 'ascii'), data])) >>> 0, 0);
    return Buffer.concat([head, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // greyscale
  const rows = Buffer.alloc((width + 1) * height);
  for (let i = 0; i < rows.length; i++) rows[i] = i % (width + 1) === 0 ? 0 : (Math.random() * 256) | 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const hasChromium = (() => {
  try {
    return existsSync(chromium.executablePath());
  } catch {
    return false;
  }
})();

describe.skipIf(!hasChromium)('images-oversized-delivery in a real browser', () => {
  const big = noisePng(2000, 1000);
  const right = noisePng(400, 200);
  const server = http.createServer((req, res) => {
    if (req.url === '/big.png') return void res.writeHead(200, { 'content-type': 'image/png', 'content-length': big.length }).end(big);
    if (req.url === '/right.png') return void res.writeHead(200, { 'content-type': 'image/png', 'content-length': right.length }).end(right);
    res.writeHead(200, { 'content-type': 'text/html' });
    if (req.url === '/lazy') {
      const attributes = 'loading="lazy" width="200" height="100" alt="far"';
      return void res.end(`<!doctype html><html lang="en"><head><title>Lazy</title></head><body><img src="/right.png" width="200" height="100" alt="right">
        <div style="height:20000px"></div><img src="/big.png" style="max-width:100%;height:auto" ${attributes}><img src="/big.png" srcset="/big.png 2x" ${attributes}>
        <div style="display:none"><img src="/big.png" ${attributes}></div></body></html>`);
    }
    res.end(`<!doctype html><html lang="en"><head><title>Sizing</title></head><body>
      <img src="/big.png" width="200" height="100" alt="big"><img src="/right.png" width="200" height="100" alt="right"></body></html>`);
  });
  afterAll(() => server.close());

  beforeAll(() => new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve)));

  it('judges a lazy image the render never loaded, and counts one it cannot', async () => {
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const result = await new Auditor({ measureCwv: true, categories: ['images'] }).audit(`${base}/lazy`);
    const finding = result.categoryResults[0].results.find((r) => r.ruleId === 'images-oversized-delivery')!;
    expect(finding.details).toMatchObject({ notLoadedCount: 2, notLoadedNotJudged: 1, oversized: [{ url: `${base}/big.png`, natural: '2000×1000', displayed: '200×100' }] });
  }, 60_000);

  it('flags the 2000 px image shown at 200 px and not the one sized for its box', async () => {
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const result = await new Auditor({ measureCwv: true, categories: ['images'] }).audit(`${base}/`);
    const finding = result.categoryResults[0].results.find((r) => r.ruleId === 'images-oversized-delivery')!;
    expect(finding.status).toBe('fail');
    const flagged = (finding.details?.oversized as Array<{ url: string; natural: string; displayed: string }>).map((o) => o.url);
    expect(flagged).toEqual([`${base}/big.png`]);
  }, 60_000);
});
