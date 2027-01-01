/**
 * images-loaded-not-shown: the rule on probe results, and the image-sizing
 * probe's not-shown count in a real browser.
 */
import { describe, it, expect } from 'vitest';
import { deflateSync, crc32 } from 'node:zlib';
import { chromium } from 'playwright';
import { createTestContext } from '../../testing/test-context.js';
import { loadedNotShownRule } from './loaded-not-shown.js';
import { IMAGE_SIZING_PROBE, readImageSizing } from '../../render/image-sizing.js';

function rendered(probe: unknown) {
  const context = createTestContext('<html></html>', { url: 'https://example.com/' });
  context.renderedHtml = '<html></html>';
  context.probes = { imageSizing: probe };
  return context;
}

const shown = { src: 'https://example.com/a.png', naturalWidth: 400, naturalHeight: 200, width: 400, height: 200 };

describe('images-loaded-not-shown (advisory)', () => {
  it('warns on loaded images that are not shown, naming the first', async () => {
    const result = await loadedNotShownRule.run(
      rendered({ images: [shown], loadedNotShown: 2, loadedNotShownSample: ['https://example.com/slide2.jpg', 'https://example.com/slide3.jpg'] })
    );
    expect(result.status).toBe('warn');
    expect(result.message).toBe('2 images were downloaded but are not shown; first, https://example.com/slide2.jpg');
    expect(result.details?.loadedNotShown).toBe(2);
  });

  it('leaves out the image the browser painted as the LCP element', async () => {
    const context = rendered({ images: [shown], loadedNotShown: 1, loadedNotShownSample: ['https://example.com/snow.png'] });
    context.cwv = { lcp: 900, lcpResourceUrl: 'https://example.com/snow.png' };
    expect((await loadedNotShownRule.run(context)).status).toBe('pass');
    context.cwv = { lcp: 900, lcpResourceUrl: 'https://example.com/a.png' };
    expect((await loadedNotShownRule.run(context)).status).toBe('warn');
  });

  it("adds what the listed images weighed, from the render's network ledger", async () => {
    const context = rendered({
      images: [shown],
      loadedNotShown: 3,
      loadedNotShownSample: ['https://example.com/slide2.jpg', 'https://example.com/slide3.jpg', 'https://example.com/unsized.jpg'],
    });
    const asset = (url: string, transferBytes?: number) => ({
      url,
      resourceType: 'image',
      statusCode: 200,
      headers: {},
      redirectChain: [],
      redirectLoop: false,
      ...(transferBytes !== undefined && { transferBytes }),
    });
    context.assets = [
      asset('https://example.com/slide2.jpg', 120_000),
      asset('https://example.com/slide3.jpg', 80_000),
      asset('https://example.com/unsized.jpg'),
    ];
    const result = await loadedNotShownRule.run(context);
    expect(result.details).toMatchObject({ sampleSized: 2, sampleTransferBytes: 200_000 });

    // A renderer without the ledger (the desktop app) lists the images unsized
    context.assets = undefined;
    expect((await loadedNotShownRule.run(context)).details?.sampleTransferBytes).toBeUndefined();
  });

  it('matches a long image URL in full, and shortens it only in the report', async () => {
    const long = `https://cdn.example.com/img/${'a'.repeat(400)}.jpg?sig=${'b'.repeat(100)}`;
    const context = rendered({ images: [shown], loadedNotShown: 1, loadedNotShownSample: [long] });
    context.assets = [
      { url: long, resourceType: 'image', statusCode: 200, headers: {}, redirectChain: [], redirectLoop: false, transferBytes: 90_000 },
    ];
    const result = await loadedNotShownRule.run(context);
    expect(result.details).toMatchObject({ sampleSized: 1, sampleTransferBytes: 90_000, sample: [long.slice(0, 300)] });
    expect(result.message).toBe(`1 image was downloaded but is not shown; first, ${long.slice(0, 300)}`);
  });

  it('does not advise the attribute the images already have', async () => {
    const advice = async (lazy?: number) =>
      (await loadedNotShownRule.run(rendered({ images: [shown], loadedNotShown: 3, ...(lazy !== undefined && { loadedNotShownLazy: lazy }) }))).details?.['recommendation'];
    expect(await advice()).toMatch(/^Give images that start hidden .* loading="lazy"/);
    expect(await advice(3)).toMatch(/^Add images that start hidden .* All of these already have loading="lazy"/);
    expect(await advice(3)).not.toContain('Give');
    expect(await advice(1)).toMatch(/give those without it loading="lazy"\. 1 of these 3 already has it/);
  });

  it('passes when every loaded image is shown', async () => {
    const result = await loadedNotShownRule.run(rendered({ images: [shown], loadedNotShown: 0, loadedNotShownSample: [] }));
    expect(result.status).toBe('pass');
  });

  it('is not measured without a render, or with a result that has no count', async () => {
    const noRender = createTestContext('<html></html>');
    expect(await loadedNotShownRule.run(noRender)).toMatchObject({ status: 'not-measured', reason: 'needs-render' });
    expect(await loadedNotShownRule.run(rendered(undefined))).toMatchObject({ status: 'not-measured', reason: 'probe-failed' });
    // The older shape, a bare array of displayed images, carries no count
    expect(await loadedNotShownRule.run(rendered([shown]))).toMatchObject({ status: 'not-measured', reason: 'probe-failed' });
  });

  it('is not measured on a page with no loaded images', async () => {
    const result = await loadedNotShownRule.run(rendered({ images: [], loadedNotShown: 0, loadedNotShownSample: [] }));
    expect(result).toMatchObject({ status: 'not-measured', reason: 'not-applicable' });
    expect(loadedNotShownRule.advisory).toBe(true);
    expect(loadedNotShownRule.requiresRender).toBe(true);
  });

  it('reads both probe shapes', () => {
    expect(readImageSizing([shown])?.images).toEqual([shown]);
    expect(readImageSizing({ images: [], loadedNotShown: 1 })?.loadedNotShown).toBe(1);
    expect(readImageSizing(null)).toBeUndefined();
  });
});

/** A solid greyscale PNG of the given size, as a data: URL */
function pngDataUrl(width: number, height: number): string {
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
  ihdr[8] = 8;
  ihdr[9] = 0;
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.alloc((width + 1) * height, 128))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  return `data:image/png;base64,${png.toString('base64')}`;
}

describe('the image-sizing probe in a real browser', () => {
  it('counts loaded images that are hidden or boxless, and not tracking pixels', async (ctx) => {
    const image = pngDataUrl(40, 20);
    const pixel = pngDataUrl(1, 1);
    // The size of WordPress.com's statistics pixel
    const statistics = pngDataUrl(6, 5);
    // Skipped, not failed, where no Playwright browser is installed
    const browser = await chromium.launch().catch((error: Error) => {
      if (/Executable doesn't exist/i.test(error.message)) return null;
      throw error;
    });
    if (!browser) return ctx.skip();
    try {
      const page = await browser.newPage();
      // A signed CDN address longer than a report line, served by the test
      const cdn = `https://cdn.example.test/slide.png?sig=${'x'.repeat(400)}`;
      const bytes = Buffer.from(image.slice(image.indexOf(',') + 1), 'base64');
      await page.route('https://cdn.example.test/**', (route) => route.fulfill({ contentType: 'image/png', body: bytes }));
      await page.setContent(
        `<div style="height:3000px"></div><img src="${image}" width="40" height="20" alt="shown">` +
          `<img src="${image}#hidden" style="display:none" alt="hidden">` +
          `<div style="display:none"><img src="${image}#in-hidden-parent" alt="tab"></div>` +
          `<img src="${image}#invisible" style="visibility:hidden" alt="invisible">` +
          `<img src="${cdn}" style="display:none" alt="slide">` +
          `<img id="filtered" loading="lazy" src="${image}#filtered" width="40" height="20" style="position:absolute;top:0" alt="card">` +
          `<img src="${pixel}" width="1" height="1" style="display:none" alt="">` +
          `<img src="${statistics}" style="display:none" alt="">`,
        { waitUntil: 'load' }
      );
      // A filter that hides a lazy card once it has loaded
      await page.waitForFunction("document.getElementById('filtered').naturalWidth > 0");
      await page.evaluate("document.getElementById('filtered').style.display = 'none'");
      const result = readImageSizing(await page.evaluate(IMAGE_SIZING_PROBE.script as string));
      expect(result?.images).toHaveLength(1);
      // Where it is on the page, for images-lazy-loading
      expect(result!.images[0]!.top).toBeGreaterThan(result!.screenHeight!);
      expect(result?.loadedNotShown).toBe(5);
      expect(result?.loadedNotShownLazy).toBe(1);
      // data: images are counted, not listed; a listed URL is whole, so it matches the network ledger
      expect(result?.loadedNotShownSample).toEqual([cdn]);
    } finally {
      await browser.close();
    }
  }, 60_000);
});
