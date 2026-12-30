/**
 * The mobile-friendly rules with the mobile render's phone-layout probes,
 * and without them.
 */
import { describe, it, expect } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { fontSizeRule } from './font-size.js';
import { horizontalScrollRule } from './horizontal-scroll.js';
import { touchTargetsRule } from '../a11y/touch-targets.js';
import type { ContentWidth, FontSizeSample, TapTargets } from '../../render/phone-layout.js';

const HTML = '<html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><p>Text</p></body></html>';

function phone(probes: { fontSizes?: FontSizeSample; contentWidth?: ContentWidth; tapTargets?: TapTargets }, html = HTML) {
  const context = createTestContext(html);
  context.mobileProbes = probes;
  return context;
}

/** The page width reading of a page without a device-width viewport, laid out 980px wide */
const NO_VIEWPORT: ContentWidth = { viewportWidth: 980, screenWidth: 393, contentWidth: 980, clipped: false, widest: [], zoom: 0.401 };
/** A device-width page with a 620px table, which the phone shrinks to fit */
const SHRUNK: ContentWidth = {
  viewportWidth: 393,
  screenWidth: 393,
  contentWidth: 620,
  clipped: false,
  widest: [{ element: 'body>table', right: 620 }],
  zoom: 0.634,
};

const sample = (sampledChars: number, smallChars: number, zoom = 1): FontSizeSample => ({
  sampledNodes: 10,
  sampledChars,
  smallChars,
  small: smallChars > 0 ? [{ element: 'footer>p.legal', fontSize: 10, text: 'Terms apply' }] : [],
  zoom,
});

describe('mobile-font-size from the phone render', () => {
  it('fails when under 60% of the text is 12px or larger, naming an example', async () => {
    const result = await fontSizeRule.run(phone({ fontSizes: sample(1000, 500) }));
    expect(result.status).toBe('fail');
    expect(result.message).toContain('footer>p.legal');
    expect(result.message).toContain('10px');
    expect(result.details).toMatchObject({ measured: 'phone-width render', legiblePercent: 50 });
  });

  it('says when the text is small because the phone shows the page zoomed out', async () => {
    const result = await fontSizeRule.run(phone({ fontSizes: sample(1000, 1000, 0.401), contentWidth: NO_VIEWPORT }));
    expect(result.status).toBe('fail');
    expect(result.message).toContain('no device-width viewport');
    expect(result.message).toContain('40% size');
    expect(result.details).toMatchObject({ zoom: 0.401 });
    expect((await fontSizeRule.run(phone({ fontSizes: sample(1000, 500) }))).message).not.toContain('viewport');
  });

  it('blames content wider than the screen, not the viewport, when a device-width page is shrunk to fit', async () => {
    const result = await fontSizeRule.run(phone({ fontSizes: sample(1000, 1000, 0.634), contentWidth: SHRUNK }));
    expect(result.status).toBe('fail');
    expect(result.message).not.toContain('viewport');
    expect(result.message).toContain('content 620px wide does not fit the 393px screen');
    expect(result.message).toContain('63% size');
  });

  it('gives the zoom alone when the page width was not read', async () => {
    const result = await fontSizeRule.run(phone({ fontSizes: sample(1000, 1000, 0.634) }));
    expect(result.message).toContain('(the phone shows the page at 63% size)');
    expect(result.message).not.toContain('viewport');
  });

  it('warns when some text is small but at least 60% is legible', async () => {
    const result = await fontSizeRule.run(phone({ fontSizes: sample(1000, 100) }));
    expect(result.status).toBe('warn');
    expect(result.message).toMatch(/^10% of the text is under 12px/);
    expect((await fontSizeRule.run(phone({ fontSizes: sample(1000, 51) }))).status).toBe('warn');
  });

  it('passes a footnote or a count, and still names it', async () => {
    const result = await fontSizeRule.run(phone({ fontSizes: sample(1000, 3) }));
    expect(result.status).toBe('pass');
    expect(result.message).toMatch(/Under 1% is smaller, such as "Terms apply" at 10px/);
    expect(result.details).toMatchObject({ smallChars: 3, legiblePercent: 100 });
  });

  it('passes when all measured text is legible, even if the CSS has a small size somewhere', async () => {
    const html = '<html><body><p style="font-size:8px">tiny</p></body></html>';
    expect((await fontSizeRule.run(createTestContext(html))).status).not.toBe('pass');
    expect((await fontSizeRule.run(phone({ fontSizes: sample(1000, 0) }, html))).status).toBe('pass');
  });

  it('reads the source when the mobile render did not run or the probe failed', async () => {
    const html = '<html><body><p style="font-size:8px">tiny</p></body></html>';
    const without = await fontSizeRule.run(createTestContext(html));
    const failedProbe = await fontSizeRule.run(
      phone({ contentWidth: { viewportWidth: 393, screenWidth: 393, contentWidth: 393, clipped: false, widest: [] } }, html)
    );
    expect(failedProbe).toEqual(without);
  });
});

describe('mobile-horizontal-scroll from the phone render', () => {
  const width = (contentWidth: number, clipped = false, viewportWidth = 393): ContentWidth => ({
    viewportWidth,
    screenWidth: 393,
    contentWidth,
    clipped,
    widest: contentWidth > 393 ? [{ element: 'div.promo-table', right: contentWidth }] : [],
  });

  it('fails when the page is wider than the phone and scrolls sideways, naming the element', async () => {
    const result = await horizontalScrollRule.run(phone({ contentWidth: width(900) }));
    expect(result.status).toBe('fail');
    expect(result.message).toContain('div.promo-table');
  });

  it('passes a page that fits, and one whose wider content is clipped', async () => {
    expect((await horizontalScrollRule.run(phone({ contentWidth: width(393) }))).status).toBe('pass');
    expect((await horizontalScrollRule.run(phone({ contentWidth: width(900, true) }))).status).toBe('pass');
  });

  it('takes one pixel over for layout rounding, not a scrolling page', async () => {
    expect((await horizontalScrollRule.run(phone({ contentWidth: width(394) }))).status).toBe('pass');
    expect((await horizontalScrollRule.run(phone({ contentWidth: width(395) }))).status).toBe('fail');
  });

  it('passes content that fits a layout wider than the screen, saying the phone zooms out', async () => {
    const result = await horizontalScrollRule.run(phone({ contentWidth: width(980, false, 980) }));
    expect(result.status).toBe('pass');
    expect(result.message).toContain('no device-width viewport');
    expect(result.message).toContain('980px');
  });

  it('leaves a page without a device-width viewport to the viewport rules, even when its content is wider than 980px', async () => {
    const result = await horizontalScrollRule.run(phone({ contentWidth: width(1201, false, 980) }));
    expect(result.status).toBe('pass');
    expect(result.message).toContain('no device-width viewport');
    expect(result.message).toContain('1201px');
    expect(result.message).not.toContain('980px phone screen');
  });

  it('says the phone zooms out, not that the page scrolls, when it shrinks a device-width page to fit', async () => {
    const shrunk = await horizontalScrollRule.run(phone({ contentWidth: { ...width(620), zoom: 0.634 } }));
    expect(shrunk.status).toBe('fail');
    expect(shrunk.message).toContain('63% size');
    expect(shrunk.message).not.toContain('scrolls sideways');
    const scrolls = await horizontalScrollRule.run(phone({ contentWidth: { ...width(620), zoom: 1 } }));
    expect(scrolls.message).toContain('scrolls sideways');
  });

  it('reads the source without the probe', async () => {
    const result = await horizontalScrollRule.run(createTestContext(HTML));
    expect(result.details?.['measured']).toBeUndefined();
  });
});

describe('a11y-touch-targets from the phone render', () => {
  const taps = (crowded: number, zoom = 1): TapTargets => ({
    checked: 30,
    undersized: crowded + 2,
    crowded,
    examples: crowded > 0 ? [{ element: 'nav>a.icon', width: 16, height: 16 }] : [],
    zoom,
  });

  it('fails when an undersized target has another too close, naming it', async () => {
    const result = await touchTargetsRule.run(phone({ tapTargets: taps(3) }));
    expect(result.status).toBe('fail');
    expect(result.message).toContain('nav>a.icon (16x16px)');
    expect(result.details).toMatchObject({ measured: 'phone-width render', crowded: 3 });
  });

  it('says what it did not look at where the page has more targets than it measures', async () => {
    const passed = await touchTargetsRule.run(phone({ tapTargets: { ...taps(0), checked: 5000, notLookedAt: 1200 } }));
    expect(passed.message).toMatch(/^The first 5000 tap targets at a phone's width are .*; 1200 links and controls after them were not looked at$/);
    expect(passed.details).toMatchObject({ checked: 5000, notLookedAt: 1200 });
    expect((await touchTargetsRule.run(phone({ tapTargets: { ...taps(3), notLookedAt: 1 } }))).message).toMatch(/; 1 link or control after them was not looked at$/);
    expect((await touchTargetsRule.run(phone({ tapTargets: taps(0) }))).message).toMatch(/^All 30 tap targets/);
  });

  it('says when the targets are small because the phone shows the page zoomed out', async () => {
    const result = await touchTargetsRule.run(phone({ tapTargets: taps(2, 0.401), contentWidth: NO_VIEWPORT }));
    expect(result.status).toBe('fail');
    expect(result.message).toContain('no device-width viewport');
    expect(result.message).toContain('40% size');
    expect((await touchTargetsRule.run(phone({ tapTargets: taps(2) }))).message).not.toContain('viewport');

    const shrunk = await touchTargetsRule.run(phone({ tapTargets: taps(2, 0.634), contentWidth: SHRUNK }));
    expect(shrunk.message).not.toContain('viewport');
    expect(shrunk.message).toContain('content 620px wide does not fit the 393px screen');
  });

  it('passes when the small targets have room around them', async () => {
    expect((await touchTargetsRule.run(phone({ tapTargets: taps(0) }))).status).toBe('pass');
  });

  it('comes before axe, which comes before the source', async () => {
    const context = phone({ tapTargets: taps(0) });
    context.renderedHtml = HTML;
    context.probes = {
      axe: {
        version: '4.14.1',
        violations: [{ id: 'target-size', impact: 'serious', tags: [], help: '', helpUrl: '', nodes: 1, targets: ['#a'] }],
      },
    };
    expect((await touchTargetsRule.run(context)).details?.['measured']).toBe('phone-width render');
    delete context.mobileProbes;
    expect((await touchTargetsRule.run(context)).details?.['engine']).toContain('axe-core');
  });
});
