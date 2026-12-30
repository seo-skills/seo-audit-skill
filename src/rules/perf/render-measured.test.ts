/**
 * The performance rules that read what the render measured: the LCP element
 * as the page reported it, LCP's sub-parts and the largest layout shift.
 * Without those readings each rule keeps its no-render behaviour.
 */
import { describe, it, expect } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { lcpHintsRule } from './lcp-hints.js';
import { lazyAboveFoldRule } from './lazy-above-fold.js';
import { lcpRule } from './lcp.js';
import { clsRule } from './cls.js';
import { lcpSubpartsRule } from './lcp-subparts.js';
import { clsUnsizedImageRule, shiftingImage } from './cls-unsized-image.js';
import { evaluateGate } from '../../scoring/gate.js';
import type { AuditResult, CoreWebVitals, ImageInfo, LayoutShiftInfo, RuleResult } from '../../types.js';

const URL_ = 'https://www.example.com/page';

function page(html: string, cwv: CoreWebVitals = {}, images: ImageInfo[] = []) {
  return createTestContext(html, { url: URL_, cwv, images });
}

const image = (src: string, lazy = false): ImageInfo => ({ src, alt: 'x', hasAlt: true, isLazyLoaded: lazy }) as ImageInfo;

describe('perf-lcp-hints with the measured LCP element', () => {
  const hero = (node: CoreWebVitals['lcpNode'], resource = 'https://www.example.com/hero.jpg'): CoreWebVitals => ({
    lcp: 1800,
    lcpElement: 'main>img.hero',
    lcpResourceUrl: resource,
    lcpNode: node,
  });

  it('judges a lazy LCP image a script inserted by its missing markup, and leaves the lazy loading to perf-lazy-above-fold', async () => {
    const node = hero({ tag: 'img', loading: 'lazy', currentSrc: 'https://www.example.com/hero.jpg' });
    const inserted = await lcpHintsRule.run(page('<html><body><h1>Shop</h1></body></html>', node));
    expect(inserted.status).toBe('warn');
    expect(inserted.message).toContain('not in the initial HTML');

    const html = '<html><body><img src="/hero.jpg" loading="lazy"></body></html>';
    const inMarkup = await lcpHintsRule.run(page(html, node));
    expect(inMarkup).toMatchObject({ status: 'not-measured', reason: 'not-applicable' });
    expect(inMarkup.message).toContain('perf-lazy-above-fold');
    expect((await lazyAboveFoldRule.run(page(html, node))).status).toBe('fail');
  });

  it('warns when the LCP image is not in the initial HTML and not preloaded', async () => {
    const result = await lcpHintsRule.run(
      page('<html><body><div class="hero"></div></body></html>', hero({ tag: 'div' }, 'https://www.example.com/bg.jpg'))
    );
    expect(result.status).toBe('warn');
    expect(result.message).toContain('not in the initial HTML');
    expect(result.details).toMatchObject({ inInitialHtml: false, preloaded: false });
  });

  it('warns when the LCP image is in the HTML without fetchpriority="high"', async () => {
    const html = '<html><body><img src="/hero.jpg" alt="Hero"></body></html>';
    const result = await lcpHintsRule.run(page(html, hero({ tag: 'img', currentSrc: 'https://www.example.com/hero.jpg' })));
    expect(result.status).toBe('warn');
    expect(result.message).toContain('fetchpriority="high"');
  });

  it('passes an LCP image in the HTML with fetchpriority="high", with no preload needed', async () => {
    const html = '<html><body><img src="hero.jpg" fetchpriority="high" alt="Hero"></body></html>';
    const result = await lcpHintsRule.run(
      page(html, hero({ tag: 'img', fetchPriority: 'high', currentSrc: 'https://www.example.com/hero.jpg' }))
    );
    expect(result.status).toBe('pass');
  });

  it('finds the image through srcset and a high-priority preload', async () => {
    const srcset = '<html><body><img src="/s.jpg" srcset="/s.jpg 400w, /hero.jpg 1200w" fetchpriority="high" alt=""></body></html>';
    expect((await lcpHintsRule.run(page(srcset, hero({ tag: 'img', fetchPriority: 'high' })))).status).toBe('pass');
    const preload =
      '<html><head><link rel="preload" as="image" href="/bg.jpg" fetchpriority="high"></head><body><div class="hero"></div></body></html>';
    expect((await lcpHintsRule.run(page(preload, hero({ tag: 'div' }, 'https://www.example.com/bg.jpg')))).status).toBe('pass');
  });

  it.each([
    // A footer's lazy <img> draws the same file the hero has as its background
    ['div', '<img src="/hero.jpg" loading="lazy" alt="">'],
    ['video', '<video poster="/hero.jpg"></video>'],
  ])('asks for a preload where the LCP element, a <%s>, takes no fetchpriority', async (tag, body) => {
    const measure = (head: string) => lcpHintsRule.run(page(`<html><head>${head}</head><body>${body}</body></html>`, hero({ tag, fetchPriority: 'high' })));
    const without = await measure('');
    expect(without.status).toBe('warn');
    expect(without.message).toContain('is not preloaded; this element takes no fetchpriority, so use <link rel="preload" as="image" fetchpriority="high">');
    expect((await measure('<link rel="preload" as="image" href="/hero.jpg">')).message).toContain('is preloaded without high priority');
    expect((await measure('<link rel="preload" as="image" href="/hero.jpg" fetchpriority="high">')).status).toBe('pass');
  });

  it('resolves the HTML against the URL that served the page, after a redirect', async () => {
    // Requested on the apex without a slash; served from www. with one
    const html = '<html><body><img src="hero.jpg" fetchpriority="high" alt="Hero"></body></html>';
    const served = 'https://www.example.com/blog/hero.jpg';
    const redirected = createTestContext(html, {
      url: 'https://example.com/blog',
      finalUrl: 'https://www.example.com/blog/',
      cwv: hero({ tag: 'img', fetchPriority: 'high', currentSrc: served }, served),
    });
    const result = await lcpHintsRule.run(redirected);
    expect(result.status).toBe('pass');
    expect(result.details).toMatchObject({ inInitialHtml: true });

    // And against the document's <base href>, as the page context records it
    const based = createTestContext(
      '<html><head><base href="/media/"></head><body><img src="hero.jpg" fetchpriority="high" alt=""></body></html>',
      {
        url: 'https://example.com/blog',
        finalUrl: 'https://www.example.com/blog/',
        baseUrl: 'https://www.example.com/media/',
        cwv: hero({ tag: 'img', fetchPriority: 'high' }, 'https://www.example.com/media/hero.jpg'),
      }
    );
    expect((await lcpHintsRule.run(based)).status).toBe('pass');
  });

  it('reads srcset candidates whose URLs hold commas, as image CDNs write them', async () => {
    const cdn = 'https://res.cloudinary.com/demo/image/upload';
    const html = `<html><body><img src="/s.jpg" srcset="${cdn}/w_400,c_fill/hero.jpg 400w, ${cdn}/w_800,c_fill/hero.jpg 800w" fetchpriority="high" alt=""></body></html>`;
    const result = await lcpHintsRule.run(page(html, hero({ tag: 'img', fetchPriority: 'high' }, `${cdn}/w_800,c_fill/hero.jpg`)));
    expect(result.status).toBe('pass');

    // Candidates may also be separated by a bare comma after a descriptor
    const tight = '<html><body><img src="/a.jpg" srcset="/a.jpg 1x,/hero.jpg 2x" fetchpriority="high" alt=""></body></html>';
    expect((await lcpHintsRule.run(page(tight, hero({ tag: 'img', fetchPriority: 'high' }))))).toMatchObject({ status: 'pass' });

    const preload = `<html><head><link rel="preload" as="image" imagesrcset="${cdn}/w_400,c_fill/bg.jpg 400w, ${cdn}/w_800,c_fill/bg.jpg 800w" fetchpriority="high"></head><body><div class="hero"></div></body></html>`;
    expect((await lcpHintsRule.run(page(preload, hero({ tag: 'div' }, `${cdn}/w_800,c_fill/bg.jpg`)))).status).toBe('pass');
  });

  it('finds an image whose URL the render cut short', async () => {
    const long = `https://www.example.com/hero.jpg?${'q'.repeat(3000)}`;
    const html = `<html><body><img src="${long}" fetchpriority="high" alt=""></body></html>`;
    const result = await lcpHintsRule.run(page(html, hero({ tag: 'img', fetchPriority: 'high' }, `${long.slice(0, 2048)}…`)));
    expect(result.status).toBe('pass');
    expect(result.details).toMatchObject({ inInitialHtml: true });
  });

  it('reads image preloads in the HTTP Link header', async () => {
    const background = hero({ tag: 'div' }, 'https://www.example.com/blog/hero.jpg');
    const html = '<html><head><base href="/media/"></head><body><div class="hero"></div></body></html>';
    const served = (link: string) =>
      createTestContext(html, {
        url: 'https://www.example.com/blog/',
        baseUrl: 'https://www.example.com/media/',
        headers: { link },
        cwv: background,
      });
    // The target resolves against the URL of the response, not the document's <base href>
    const high = await lcpHintsRule.run(served('<hero.jpg>; rel=preload; as=image; fetchpriority=high, </app.css>; rel=preload; as=style'));
    expect(high.status).toBe('pass');
    expect(high.details).toMatchObject({ inInitialHtml: false, preloaded: true });

    const plain = await lcpHintsRule.run(served('</blog/hero.jpg>; rel="preload"; as="image"'));
    expect(plain.status).toBe('warn');
    expect(plain.message).toContain('fetchpriority="high"');

    const cdn = await lcpHintsRule.run(
      served('</x.jpg>; rel=preload; as=image; imagesrcset="/blog/w_400,c_fill/a.jpg 400w, /blog/hero.jpg 800w"; fetchpriority=high')
    );
    expect(cdn.status).toBe('pass');

    // A preload of something else, or of the image as another type, does not count
    for (const link of ['<hero.jpg>; rel=prefetch; as=image', '<hero.jpg>; rel=preload; as=fetch']) {
      expect((await lcpHintsRule.run(served(link))).message, link).toContain('not in the initial HTML');
    }
  });

  it('passes a text LCP element: there is no image to prioritise', async () => {
    const result = await lcpHintsRule.run(
      page('<html><body><img src="/a.jpg" loading="lazy"><h1>Big headline</h1></body></html>', {
        lcp: 900,
        lcpElement: 'h1',
        lcpNode: { tag: 'h1' },
      })
    );
    expect(result.status).toBe('pass');
    expect(result.message).toContain('text');
  });

  it('does not guess the LCP element from the markup when the render did not describe it', async () => {
    const html = '<html><body><img class="hero" src="/hero.jpg" loading="lazy"></body></html>';
    const guessed = await lcpHintsRule.run(page(html));
    const electron = await lcpHintsRule.run(page(html, { lcp: 1800, cls: 0 }));
    expect(guessed.status).toBe('not-measured');
    expect(guessed.reason).toBe('needs-render');
    expect(electron.status).toBe('not-measured');
  });
});

describe('perf-lazy-above-fold with the measured LCP element', () => {
  it('fails a lazy LCP image wherever it sits in the source', async () => {
    const images = [image('/a.jpg'), image('/b.jpg'), image('/c.jpg'), image('/d.jpg'), image('/hero.jpg', true)];
    const result = await lazyAboveFoldRule.run(
      page('<html><body></body></html>', { lcp: 2000, lcpElement: 'img.hero', lcpNode: { tag: 'img', loading: 'lazy' } }, images)
    );
    expect(result.status).toBe('fail');
    expect(result.message).toContain('img.hero');
  });

  it('fails a lazy LCP image a script inserted, on a page with no image in its HTML', async () => {
    const result = await lazyAboveFoldRule.run(
      page('<html><body></body></html>', { lcp: 2000, lcpElement: 'img', lcpNode: { tag: 'img', loading: 'lazy' } })
    );
    expect(result.status).toBe('fail');
  });

  it('warns, not fails, on a lazy first image that is not the LCP element', async () => {
    const images = [image('/logo.png', true), image('/b.jpg')];
    const measured = await lazyAboveFoldRule.run(
      page('<html><body></body></html>', { lcp: 2000, lcpElement: 'h1', lcpNode: { tag: 'h1' } }, images)
    );
    expect(measured.status).toBe('warn');
    const guessed = await lazyAboveFoldRule.run(page('<html><body></body></html>', {}, images));
    expect(guessed.status).toBe('not-measured');
  });
});

describe('cwv-lcp and cwv-cls show what the render saw', () => {
  it('cwv-lcp details carry the sub-parts, and the message names the element', async () => {
    const parts = { ttfb: 400, loadDelay: 1900, loadTime: 600, renderDelay: 300 };
    const result = await lcpRule.run(
      page('<html></html>', { lcp: 3200, lcpElement: 'main>img.hero', lcpResourceUrl: 'https://www.example.com/hero.jpg', lcpParts: parts })
    );
    expect(result.status).toBe('warn');
    expect(result.message).toBe('LCP is 3.20s, one sample from the render (needs improvement, should be under 2.5s); LCP element: main>img.hero');
    expect(result.details).toMatchObject({ parts, element: 'main>img.hero', resourceUrl: 'https://www.example.com/hero.jpg' });
  });

  it('cwv-cls names the largest shift\'s element', async () => {
    const shift: LayoutShiftInfo = { time: 612, value: 0.18, sources: ['p#para', 'body>p'], precedingImages: [] };
    const result = await clsRule.run(page('<html></html>', { cls: 0.18, clsLargestShiftTarget: '#para', clsShift: shift }));
    expect(result.status).toBe('warn');
    expect(result.message).toContain('the largest shift moved #para');
    expect(result.details).toMatchObject({ largestShift: { element: '#para', value: 0.18, time: 612, moved: shift.sources } });
  });

  it('keep their messages when the render reported no attribution', async () => {
    expect((await lcpRule.run(page('<html></html>', { lcp: 3200 }))).message).toBe(
      'LCP is 3.20s, one sample from the render (needs improvement, should be under 2.5s)'
    );
    expect((await clsRule.run(page('<html></html>', { cls: 0.3 }))).message).toBe('CLS is 0.300 (poor, should be under 0.1)');
  });
});

describe('perf-lcp-subparts', () => {
  it('is advisory and render-only', () => {
    expect(lcpSubpartsRule.advisory).toBe(true);
    expect(lcpSubpartsRule.requiresRender).toBe(true);
  });

  it('warns with the largest part when LCP is over 2.5s and a part is over 500ms', async () => {
    const result = await lcpSubpartsRule.run(
      page('<html></html>', { lcp: 3400, lcpElement: 'img.hero', lcpParts: { ttfb: 300, loadDelay: 1900, loadTime: 700, renderDelay: 500 } })
    );
    expect(result.status).toBe('warn');
    expect(result.message).toContain('load delay');
    expect(result.message).toContain('1.90s');
    expect(result.message).toContain('img.hero');
    expect(result.details).toMatchObject({ largest: 'loadDelay', largestMs: 1900 });
  });

  it('explains an LCP of exactly 2.5s, which cwv-lcp does not count as good', async () => {
    const at = { lcp: 2500, lcpParts: { ttfb: 200, loadDelay: 1600, loadTime: 400, renderDelay: 300 } };
    expect((await lcpRule.run(page('<html></html>', at))).status).toBe('warn');
    expect((await lcpSubpartsRule.run(page('<html></html>', at))).status).toBe('warn');
    expect((await lcpSubpartsRule.run(page('<html></html>', { ...at, lcp: 2400 }))).message).toBe('LCP is 2.40s, under 2.5s');
  });

  it('passes a good LCP, and a slow one spread so no part is over 500ms', async () => {
    expect((await lcpSubpartsRule.run(page('<html></html>', { lcp: 1200 }))).status).toBe('pass');
    const spread = await lcpSubpartsRule.run(
      page('<html></html>', { lcp: 2600, lcpParts: { ttfb: 500, loadDelay: 500, loadTime: 500, renderDelay: 500 } })
    );
    expect(spread.status).toBe('pass');
  });

  it('is not measured without LCP, or when a slow LCP came without sub-parts', async () => {
    expect(await lcpSubpartsRule.run(page('<html></html>'))).toMatchObject({ status: 'not-measured', reason: 'probe-failed' });
    expect(await lcpSubpartsRule.run(page('<html></html>', { lcp: 4000 }))).toMatchObject({
      status: 'not-measured',
      reason: 'probe-failed',
    });
  });

  it('never fails', async () => {
    const worst = await lcpSubpartsRule.run(
      page('<html></html>', { lcp: 12000, lcpParts: { ttfb: 9000, loadDelay: 1000, loadTime: 1000, renderDelay: 1000 } })
    );
    expect(worst.status).toBe('warn');
    expect(worst.message).toContain('time to first byte');
  });
});

describe('perf-cls-unsized-image', () => {
  const unsized = { element: 'body>img', src: 'https://www.example.com/a.png', sized: false, loadedAt: 610, height: 600 };
  const shift = (images: LayoutShiftInfo['precedingImages'], time = 612): LayoutShiftInfo => ({
    time,
    value: 0.18,
    sources: ['p#para'],
    precedingImages: images,
  });

  it('is advisory and render-only', () => {
    expect(clsUnsizedImageRule.advisory).toBe(true);
    expect(clsUnsizedImageRule.requiresRender).toBe(true);
  });

  it('warns when an unsized image before the moved element loaded just before the shift', async () => {
    const result = await clsUnsizedImageRule.run(page('<html></html>', { cls: 0.18, clsShift: shift([unsized]) }));
    expect(result.status).toBe('warn');
    expect(result.message).toContain('body>img');
    expect(result.message).toContain('p#para');
    expect(result.details).toMatchObject({ image: unsized });
  });

  it('accepts a load event that fires just after the frame that drew the image', () => {
    expect(shiftingImage([{ ...unsized, loadedAt: 640 }], 612)).toBeDefined();
  });

  it('passes when the image had dimensions, loaded long before, or loaded after', async () => {
    for (const image of [
      { ...unsized, sized: true },
      { ...unsized, loadedAt: 20 },
      { ...unsized, loadedAt: 1500 },
      { ...unsized, height: 0 },
    ]) {
      const result = await clsUnsizedImageRule.run(page('<html></html>', { cls: 0.18, clsShift: shift([image]) }));
      expect(result.status).toBe('pass');
    }
  });

  it('passes a good CLS without looking further', async () => {
    expect((await clsUnsizedImageRule.run(page('<html></html>', { cls: 0.02 }))).status).toBe('pass');
  });

  it('is not measured without CLS, or when a high CLS came without the shift\'s sources', async () => {
    expect(await clsUnsizedImageRule.run(page('<html></html>'))).toMatchObject({ status: 'not-measured', reason: 'probe-failed' });
    expect(await clsUnsizedImageRule.run(page('<html></html>', { cls: 0.3 }))).toMatchObject({
      status: 'not-measured',
      reason: 'probe-failed',
    });
    expect(
      await clsUnsizedImageRule.run(page('<html></html>', { cls: 0.3, clsShift: { ...shift([unsized]), sources: [] } }))
    ).toMatchObject({ status: 'not-measured', reason: 'could-not-verify' });
  });
});

describe('a fail_ci gate on the two advisory rules', () => {
  const audit = (row: RuleResult): AuditResult => ({
    url: URL_,
    overallScore: 90,
    timestamp: '2026-12-05T00:00:00.000Z',
    crawledPages: 1,
    categoryResults: [
      { categoryId: 'perf', score: 90, passCount: 0, warnCount: 0, failCount: 0, results: [{ ...row, details: { ...row.details, pageUrl: URL_ } }] },
    ],
  });
  const gate = (row: RuleResult) =>
    evaluateGate(audit(row), { failUnder: 0, overrides: { [row.ruleId]: { fail_ci: true } } });
  const slow: CoreWebVitals = { lcp: 5200, lcpParts: { ttfb: 200, loadDelay: 4000, loadTime: 600, renderDelay: 400 } };
  const shifted: CoreWebVitals = {
    cls: 0.3,
    clsShift: {
      time: 612,
      value: 0.3,
      sources: ['p#para'],
      precedingImages: [{ element: 'body>img', src: 'https://www.example.com/a.png', sized: false, loadedAt: 610, height: 600 }],
    },
  };

  it('never trips on their worst result, a warning', async () => {
    for (const row of [await lcpSubpartsRule.run(page('<html></html>', slow)), await clsUnsizedImageRule.run(page('<html></html>', shifted))]) {
      expect(row.status, row.ruleId).toBe('warn');
      expect(gate(row).exitCode, row.ruleId).toBe(0);
    }
  });

  it('is unevaluated when the render could not tell, so the gate exits 1', async () => {
    for (const row of [
      await lcpSubpartsRule.run(page('<html></html>', { lcp: 5200 })),
      await clsUnsizedImageRule.run(page('<html></html>', { cls: 0.3 })),
    ]) {
      const result = gate(row);
      expect(result.exitCode, row.ruleId).toBe(1);
      expect(result.unevaluated.map((u) => u.ruleId)).toEqual([row.ruleId]);
    }
  });

  it('is unevaluated on a run without a render, like every render-only rule', () => {
    for (const ruleId of ['perf-lcp-subparts', 'perf-cls-unsized-image']) {
      const row: RuleResult = { ruleId, status: 'not-measured', message: 'Needs a browser render', score: 50, reason: 'needs-render' };
      expect(gate(row).exitCode, ruleId).toBe(1);
    }
  });
});
