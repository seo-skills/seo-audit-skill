/**
 * The mobile-friendly rules with the mobile render's phone-layout probes,
 * and without them.
 */
import { describe, it, expect } from 'vitest';
import { createTestContext } from '../test-context.js';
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
    const result = await fontSizeRule.run(phone({ fontSizes: sample(1000, 1000, 0.401) }));
    expect(result.status).toBe('fail');
    expect(result.message).toContain('no device-width viewport');
    expect(result.message).toContain('40% size');
    expect(result.details).toMatchObject({ zoom: 0.401 });
    expect((await fontSizeRule.run(phone({ fontSizes: sample(1000, 500) }))).message).not.toContain('viewport');
  });

  it('warns when some text is small but at least 60% is legible', async () => {
    const result = await fontSizeRule.run(phone({ fontSizes: sample(1000, 100) }));
    expect(result.status).toBe('warn');
    expect(result.message).toMatch(/^10% of the text is under 12px/);
    expect((await fontSizeRule.run(phone({ fontSizes: sample(1000, 3) }))).message).toMatch(/^Under 1% of the text/);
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

  it('says when the targets are small because the phone shows the page zoomed out', async () => {
    const result = await touchTargetsRule.run(phone({ tapTargets: taps(2, 0.401) }));
    expect(result.status).toBe('fail');
    expect(result.message).toContain('40% size');
    expect((await touchTargetsRule.run(phone({ tapTargets: taps(2) }))).message).not.toContain('viewport');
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
