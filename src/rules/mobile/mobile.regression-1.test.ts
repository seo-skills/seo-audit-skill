// Regression: mobile-horizontal-scroll failed pages whose images only state their size
// Found on a 3,900-page Next.js site crawl, 2026-12-10
//
// Next.js <Image> writes the image's intrinsic width="1200" height="800" and a
// srcset, and the site's CSS keeps the image inside the screen. Read from the
// HTML alone, the rule took each such image for one wider than a phone, and
// counted it twice: once among all [width] elements and again among images.
// Two images reached the "3 critical issues" fail line, so 575 pages failed
// and 3,267 warned, while a 390 px render of six templates showed no page
// wider than the screen. A width and height on an image are how a page
// reserves its space before it loads (web.dev, "Optimize Cumulative Layout
// Shift"), not a request to draw it at that width.
import { describe, it, expect } from 'vitest';
import { createTestContext } from '../test-context.js';
import { horizontalScrollRule } from './horizontal-scroll.js';

function page(body: string): string {
  return `<html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body>${body}</body></html>`;
}

async function run(body: string) {
  return horizontalScrollRule.run(createTestContext(page(body)));
}

const NEXT_IMAGE = (name: string) =>
  `<img alt="${name}" width="1200" height="800" decoding="async" style="color:transparent" ` +
  `srcset="/_next/image?url=%2F${name}.png&w=1200&q=75 1x, /_next/image?url=%2F${name}.png&w=3840&q=75 2x" ` +
  `src="/_next/image?url=%2F${name}.png&w=3840&q=75">`;

describe('mobile-horizontal-scroll reads an image width as its size, not its drawn width', () => {
  it('passes a page of Next.js images that carry a srcset', async () => {
    const result = await run(NEXT_IMAGE('hero') + NEXT_IMAGE('feature') + NEXT_IMAGE('logo-wall'));
    expect(result.status).toBe('pass');
  });

  it('passes an image whose srcset and sizes let the browser pick its width', async () => {
    const result = await run(
      '<img src="a.jpg" width="1600" height="900" srcset="a-640.jpg 640w, a-1600.jpg 1600w" sizes="100vw" alt="a">'
    );
    expect(result.status).toBe('pass');
  });

  it('still flags a wide image with no srcset or sizes, once', async () => {
    const result = await run('<img src="big.jpg" width="1200">');
    expect(result.status).toBe('warn');
    expect(result.details?.totalIssues).toBe(1);
  });

  it('counts a wide iframe once', async () => {
    const result = await run('<iframe src="https://www.youtube.com/embed/x" width="800" height="450"></iframe>');
    expect(result.status).toBe('warn');
    expect(result.details?.totalIssues).toBe(1);
  });

  it('does not fail two wide images without srcset that it used to count four times', async () => {
    const result = await run('<img src="a.jpg" width="1200"><img src="b.jpg" width="1200">');
    expect(result.status).toBe('warn');
    expect(result.details?.totalIssues).toBe(2);
  });

  it('still flags other elements with a wide width attribute', async () => {
    const result = await run('<table width="900"><tr><td>wide</td></tr></table>');
    expect(result.status).toBe('warn');
    expect((result.details?.issues as Array<{ cause: string }>)[0].cause).toBe('width="900"');
  });
});
