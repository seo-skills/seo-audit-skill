/**
 * The in-page collector, in a real browser, against pages served on the
 * loopback address. Skipped when no Chromium build can be launched.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { MAX_DATA_URL_CHARS, MAX_URL_CHARS, VITALS_READ_SCRIPT } from './vitals.js';
import { initBrowser, closeBrowser, fetchPageWithPlaywright } from '../crawler/playwright-fetcher.js';
import { Auditor } from '../audit/auditor.js';
import type { AuditResult, LayoutShiftInfo, RuleResult } from '../types.js';
import { allResults } from '../testing/test-results.js';
import '../rules/loader.js';

const available = await initBrowser().then(
  () => true,
  () => false
);

/**
 * An image file with an intrinsic size. The comment pads it past the
 * bits-per-pixel floor below which the browser does not count an image as
 * the largest contentful paint.
 */
const image = (width: number, height: number): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#2a7"/><!-- ${'pad '.repeat(12_000)} --></svg>`;

const TEXT = 'A paragraph long enough to fill the screen, so that moving it is a large layout shift. '.repeat(40);
const page = (body: string, head = ''): string =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Collector fixture</title>${head}</head><body style="margin:0;font:16px/1.5 sans-serif">${body}</body></html>`;

const PAGES: Record<string, string> = {
  // A lazy hero a script inserts: the HTML shows no image at all
  '/lcp-script': page(
    `<h1>Shop</h1><script>
      const hero = document.createElement('img');
      hero.loading = 'lazy';
      hero.alt = 'Hero';
      hero.src = '/hero.svg';
      document.body.append(hero);
      document.body.append(document.createElement('button'));
    </script>`
  ),
  // The hero in the HTML, served slowly: LCP is late and the download is most of it
  '/lcp-slow': page(`<img src="/hero.svg?ms=2800" width="800" height="500" alt="Hero"><p>${TEXT.slice(0, 200)}</p>`),
  // 300 requests finish before the hero does (the server holds the hero until
  // it has answered them, and a fetch is timed once its body is read): the
  // performance timeline keeps the first 250 resource timings, so the hero's
  // is not there
  '/lcp-crowded': page(
    `<script>for (let i = 0; i < 300; i++) fetch('/hold?crowd=' + i).then((r) => r.text());</script>
     <img src="/hero.svg?after=300&ms=1200" width="800" height="500" alt="Hero">`
  ),
  // The hero inline, as a data: URI of some 64,000 characters
  '/lcp-inline': page(
    `<img src="data:image/svg+xml;base64,${Buffer.from(image(800, 500)).toString('base64')}" width="800" height="500" alt="Hero">`
  ),
  // An image without dimensions above a paragraph it pushes down when it loads
  '/shift-unsized': page(`<img src="/hero.svg?ms=700" alt="Photo"><p id="para">${TEXT}</p>`),
  // The same, but what moves is text: the paragraph's text after a line break
  '/shift-text': page(`<p><img src="/hero.svg?ms=700" alt="Photo"><br>${TEXT}</p>`),
  // The same image with width and height: its space is held from the start
  '/shift-sized': page(`<img src="/hero.svg?ms=700" width="800" height="500" alt="Photo"><p id="para">${TEXT}</p>`),
  // A banner pushes an unsized image, loaded early, and the text down
  '/shift-banner': page(
    `<img src="/logo.svg" alt="Logo"><p id="para">${TEXT}</p><script>
      addEventListener('load', () => {
        fetch('/hold?ms=1500');
        setTimeout(() => {
          const banner = document.createElement('div');
          banner.style.height = '400px';
          banner.textContent = 'Sale';
          document.body.prepend(banner);
        }, 600);
      });
    </script>`
  ),
};

// Never idle, and slow to answer a click
PAGES['/slow-click'] = page(
  `<button onclick="const end = performance.now() + 150; while (performance.now() < end);">Buy</button>
   <script>window.requestIdleCallback = () => 0;</script>`
);

let server: http.Server;
let origin = '';
let home = '';
/** `/hold?crowd=` requests answered so far */
let crowdAnswered = 0;

beforeAll(async () => {
  home = mkdtempSync(join(tmpdir(), 'seomator-vitals-'));
  process.env['SEOMATOR_HOME'] = home;
  server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const delay = Number(url.searchParams.get('ms') ?? 0);
    const send = (type: string, body: string): void => {
      setTimeout(() => {
        if (res.destroyed) return;
        res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' });
        res.end(body);
        if (url.searchParams.has('crowd')) crowdAnswered++;
      }, delay);
    };
    // Held until that many /hold?crowd= requests have been answered
    const after = Number(url.searchParams.get('after') ?? 0);
    if (after > crowdAnswered) {
      const wait = (): void => {
        if (res.destroyed) return;
        if (crowdAnswered >= after) send('image/svg+xml', image(800, 500));
        else setTimeout(wait, 10);
      };
      return wait();
    }
    if (url.pathname === '/hero.svg') return send('image/svg+xml', image(800, 500));
    if (url.pathname === '/logo.svg') return send('image/svg+xml', image(200, 60));
    if (url.pathname === '/hold') return send('text/plain', 'ok');
    const html = PAGES[url.pathname];
    if (html) return send('text/html; charset=utf-8', html);
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('not found');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await closeBrowser();
  server.closeAllConnections();
  server.close();
  rmSync(home, { recursive: true, force: true });
});

const find = (result: AuditResult, ruleId: string): RuleResult => {
  const found = allResults(result).find((r) => r.ruleId === ruleId);
  if (!found) throw new Error(`no result for ${ruleId}`);
  return found;
};

describe.skipIf(!available)('the collector in a real browser', () => {
  it('describes a script-inserted lazy LCP image, which the rules judge', async () => {
    const result = await new Auditor({ measureCwv: true, categories: ['perf', 'a11y'] }).audit(`${origin}/lcp-script`);
    const lcp = find(result, 'cwv-lcp');
    expect(lcp.details?.['element']).toContain('img');
    expect(Object.keys(lcp.details?.['parts'] as object).sort()).toEqual(['loadDelay', 'loadTime', 'renderDelay', 'ttfb']);

    const hints = find(result, 'perf-lcp-hints');
    // Lazy loading is charged once, by perf-lazy-above-fold; what is left is an image the HTML never names
    expect(hints.status).toBe('warn');
    expect(hints.details).toMatchObject({ measured: true, tag: 'img', loading: 'lazy' });
    expect(find(result, 'perf-lazy-above-fold').status).toBe('fail');

    // The button the script added has no name; only the render sees it
    const names = find(result, 'a11y-axe-names');
    expect(names.status).toBe('warn');
    expect(names.message).toContain('button-name');
  }, 60_000);

  it('names the largest LCP sub-part when LCP is slow', async () => {
    const render = await fetchPageWithPlaywright(`${origin}/lcp-slow`, 30_000, { probes: [], coverage: false });
    expect(render.cwv.lcp).toBeGreaterThan(2500);
    expect(render.cwv.lcpResourceUrl).toContain('/hero.svg');
    const result = await new Auditor({
      measureCwv: true,
      categories: ['perf'],
      browserFetcher: async () => render,
    }).audit(`${origin}/lcp-slow`);
    const subparts = find(result, 'perf-lcp-subparts');
    expect(subparts.status).toBe('warn');
    expect(subparts.details?.['largest']).toBe('loadTime');
    expect(subparts.message).toContain('load time');
  }, 60_000);

  it('times the LCP image after the resource timing buffer is full', async () => {
    const render = await fetchPageWithPlaywright(`${origin}/lcp-crowded`, 30_000, { probes: [], coverage: false });
    expect(render.cwv.lcpResourceUrl).toContain('/hero.svg');
    // Served after 1.2s: the download is load time, not render delay
    expect(render.cwv.lcpParts?.loadTime).toBeGreaterThan(1000);
  }, 60_000);

  it('reads the slowest interaction where web-vitals reports none, on a page that is never idle', async () => {
    const render = await fetchPageWithPlaywright(`${origin}/slow-click`, 30_000, { probes: [], coverage: false, simulateInteraction: true });
    expect(render.cwv.inpSynthetic).toBe(true);
    expect(render.cwv.inp).toBeGreaterThanOrEqual(144);
  }, 60_000);

  /**
   * The largest-shift reading of a page whose images, as the collector would
   * leave its store after a shift that moved `#moved`, all loaded at 490 ms
   */
  const shiftReading = async (html: string): Promise<LayoutShiftInfo> => {
    const browser = await initBrowser();
    const tab = await browser.newPage();
    try {
      await tab.setContent(html);
      await tab.evaluate(() => {
        const moved = document.getElementById('moved');
        Object.defineProperty(window, '__seomatorVitals', {
          value: {
            metrics: { cls: 0.2 },
            lcpCandidates: [],
            cls: { value: 0.2, attribution: { largestShiftEntry: { startTime: 500, value: 0.2, sources: [{ node: moved }] } } },
            longTasks: [],
            imageLoads: [...document.images].map((node) => ({ node, at: 490 })),
            resources: new Map(),
          },
        });
      });
      return ((await tab.evaluate(VITALS_READ_SCRIPT)) as { clsShift: LayoutShiftInfo }).clsShift;
    } finally {
      await tab.close();
    }
  };
  const svg = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50"/>')}`;

  it('counts an image as sized when CSS gives it a height, which getComputedStyle cannot tell', async () => {
    const shift = await shiftReading(
      `<style>.hero { height: 300px }</style>
       <img id="css" class="hero" src="${svg}"><img id="attrs" width="100" height="50" src="${svg}">
       <img id="bare" src="${svg}"><img id="inline" style="height: 120px" src="${svg}"><p id="moved">Text</p>`
    );
    const sized = Object.fromEntries(shift.precedingImages.map((i) => [i.element, i.sized]));
    expect(sized).toEqual({ 'img#css': true, 'img#attrs': true, 'img#bare': false, 'img#inline': true });
  }, 60_000);

  it('leaves out an image in a fixed overlay, which cannot push the page, and keeps one in the flow', async () => {
    const shift = await shiftReading(
      `<cookie-popup style="position:fixed;bottom:8px;right:8px"><div><img id="popup" src="${svg}"></div></cookie-popup>
       <main><img id="inflow" src="${svg}"><p id="moved">Text</p></main>`
    );
    expect(shift.precedingImages.map((i) => i.element)).toEqual(['img#inflow']);
    // The moved text is inside the fixed box too: there the image does push it
    const inside = await shiftReading(`<div style="position:fixed"><img id="popup" src="${svg}"><p id="moved">Text</p></div>`);
    expect(inside.precedingImages.map((i) => i.element)).toEqual(['img#popup']);
  }, 60_000);

  it('keeps a long image URL short: a data: URI to its start, any other to 2,048 characters', async () => {
    const big = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50"><!-- ${'pad '.repeat(5000)} --></svg>`)}`;
    const shift = await shiftReading(`<img id="big" src="${big}"><p id="moved">Text</p>`);
    const src = shift.precedingImages[0]?.src ?? '';
    expect(src.length).toBeLessThanOrEqual(MAX_DATA_URL_CHARS + 1);
    expect(src.startsWith('data:image/svg+xml,')).toBe(true);
    expect(src.endsWith('…')).toBe(true);
  }, 60_000);

  it('describes an inline LCP image without its whole data: URI', async () => {
    const render = await fetchPageWithPlaywright(`${origin}/lcp-inline`, 30_000, { probes: [], coverage: false });
    expect(render.cwv.lcpResourceUrl?.startsWith('data:image/svg+xml')).toBe(true);
    expect(render.cwv.lcpResourceUrl?.length).toBeLessThanOrEqual(MAX_DATA_URL_CHARS + 1);
    expect(render.cwv.lcpNode?.currentSrc?.length).toBeLessThanOrEqual(MAX_DATA_URL_CHARS + 1);
  }, 60_000);

  describe('layout shift from an unsized image', () => {
    const audit = async (path: string) =>
      new Auditor({ measureCwv: true, categories: ['perf'] }).audit(`${origin}${path}`);

    it('fires when an unsized image pushes the paragraph below it down', async () => {
      const result = await audit('/shift-unsized');
      const cls = find(result, 'cwv-cls');
      expect(cls.details?.['value']).toBeGreaterThanOrEqual(0.1);
      expect(cls.message).toContain('the largest shift moved');
      const rule = find(result, 'perf-cls-unsized-image');
      expect(rule.status).toBe('warn');
      expect(rule.message).toContain('/hero.svg');
      expect(rule.message).toContain('#para');
    }, 60_000);

    it('fires when what the image pushes down is text, naming the element that holds it', async () => {
      const result = await audit('/shift-text');
      expect(find(result, 'cwv-cls').details?.['value']).toBeGreaterThanOrEqual(0.1);
      const rule = find(result, 'perf-cls-unsized-image');
      expect(rule.status).toBe('warn');
      expect(rule.message).toContain('/hero.svg');
      expect(rule.message).toContain('pushing body>p');
    }, 60_000);

    it('clears when the image has width and height', async () => {
      const result = await audit('/shift-sized');
      expect(find(result, 'cwv-cls').status).toBe('pass');
      expect(find(result, 'perf-cls-unsized-image').status).toBe('pass');
    }, 60_000);

    it('does not fire when a banner pushes the image down', async () => {
      const result = await audit('/shift-banner');
      expect(find(result, 'cwv-cls').details?.['value']).toBeGreaterThanOrEqual(0.1);
      expect(find(result, 'perf-cls-unsized-image').status).toBe('pass');
    }, 60_000);
  });
});

describe('reading the collector', () => {
  /** Evaluate the read script against a hand-made store, without a browser */
  const read = (store: Record<string, unknown>, resources: Array<Record<string, unknown>> = []) =>
    runInNewContext(VITALS_READ_SCRIPT, {
      window: { __seomatorVitals: store },
      performance: {
        getEntriesByType: (type: string) =>
          type === 'navigation' ? [{ responseStart: 100, activationStart: 0 }] : resources,
      },
    }) as Record<string, unknown>;
  const store = (lcp: number, candidates: unknown[]) => ({
    metrics: { lcp },
    lcpCandidates: candidates,
    cls: null,
    longTasks: [],
    imageLoads: [],
  });
  const heading = { entry: { startTime: 900, url: '' }, element: 'h1', node: { tag: 'h1' } };
  const hero = { entry: { startTime: 900, url: 'https://x.test/hero.jpg' }, element: 'main>img', node: { tag: 'img' } };

  it('takes the last candidate painted at the LCP time, so an image in the same frame as a heading wins', () => {
    const out = read(store(900, [heading, hero]), [
      { name: 'https://x.test/hero.jpg', startTime: 150, requestStart: 300, responseEnd: 800 },
    ]);
    expect(out).toMatchObject({
      lcp: 900,
      lcpElement: 'main>img',
      lcpResourceUrl: 'https://x.test/hero.jpg',
      lcpParts: { ttfb: 100, loadDelay: 200, loadTime: 500, renderDelay: 100 },
    });
  });

  it('gives a text element no load delay or load time', () => {
    const out = read(store(900, [heading]));
    expect(out['lcpParts']).toEqual({ ttfb: 100, loadDelay: 0, loadTime: 0, renderDelay: 800 });
  });

  it('gives an inline image no load delay or load time', () => {
    const inline = { entry: { startTime: 900, url: 'data:image/png;base64,AAAA' }, element: 'main>img', node: { tag: 'img' } };
    expect(read(store(900, [inline]))['lcpParts']).toEqual({ ttfb: 100, loadDelay: 0, loadTime: 0, renderDelay: 800 });
  });

  it('reads the LCP image\'s timing from the collector\'s own record when the timeline has none', () => {
    const recorded = new Map([['https://x.test/hero.jpg', { name: 'https://x.test/hero.jpg', startTime: 150, requestStart: 300, responseEnd: 800 }]]);
    const out = read({ ...store(900, [hero]), resources: recorded });
    expect(out['lcpParts']).toEqual({ ttfb: 100, loadDelay: 200, loadTime: 500, renderDelay: 100 });
  });

  it('leaves the sub-parts out when the LCP image\'s timing is missing, rather than count its download as render delay', () => {
    const out = read(store(900, [hero]));
    expect(out['lcpResourceUrl']).toBe('https://x.test/hero.jpg');
    expect(out['lcpParts']).toBeUndefined();
  });

  it('keeps a long LCP resource URL short', () => {
    const inline = { entry: { startTime: 900, url: `data:image/png;base64,${'A'.repeat(50_000)}` }, element: 'img', node: { tag: 'img' } };
    const data = read(store(900, [inline]))['lcpResourceUrl'] as string;
    expect(data).toBe(`data:image/png;base64,${'A'.repeat(MAX_DATA_URL_CHARS - 'data:image/png;base64,'.length)}…`);
    const long = `https://x.test/hero.jpg?${'q'.repeat(5000)}`;
    const remote = { entry: { startTime: 900, url: long }, element: 'img', node: { tag: 'img' } };
    const url = read(store(900, [remote]), [{ name: long, startTime: 150, requestStart: 300, responseEnd: 800 }]);
    expect(url['lcpResourceUrl']).toBe(`${long.slice(0, MAX_URL_CHARS)}…`);
    // The full URL still finds its timing
    expect(url['lcpParts']).toMatchObject({ loadTime: 500 });
  });

  it('is null when the collector never ran', () => {
    expect(runInNewContext(VITALS_READ_SCRIPT, { window: {}, performance: {} })).toBeNull();
  });
});
