import { describe, expect, it } from 'vitest';
import type { ImageInfo } from '../../types.js';
import { createTestContext } from '../../testing/test-context.js';
import { backgroundSeoRule } from './background-seo.js';
import { filenameQualityRule } from './filename-quality.js';

describe('images-background-seo', () => {
  const page = (files: string[]) => createTestContext(`<body><main>${files.map((file) => `<span style="background-image:url(${file})"></span>`).join('')}</main></body>`);

  it('counts one loading picture behind many products once', async () => {
    const result = await backgroundSeoRule.run(page([...Array(20).fill('/loading.gif'), 'https://example.com/loading.gif']));
    expect(result.status).toBe('pass');
    expect(result.details).toMatchObject({ totalCount: 1, elementCount: 21, importantCount: 1 });
  });

  it('warns from two files on and fails above five', async () => {
    expect((await backgroundSeoRule.run(page(['/a.jpg', '/b.jpg', '/a.jpg']))).status).toBe('warn');
    expect((await backgroundSeoRule.run(page(['/a.jpg', '/b.jpg', '/c.jpg', '/d.jpg', '/e.jpg', '/f.jpg']))).status).toBe('fail');
  });
});

describe('images-filename-quality', () => {
  const run = (...names: string[]) =>
    filenameQualityRule.run(createTestContext('<body></body>', { images: names.map((name) => ({ src: `https://example.com/i/${name}`, alt: '', hasAlt: true }) as ImageInfo) }));

  it.each(['Screenshot-river-map-1-400x300.webp', 'screenshot-editor.png'])('takes %s for a described screenshot', async (name) => {
    expect((await run(name)).status).toBe('pass');
  });

  it.each([
    'screenshot.png',
    'screenshot_1.png',
    'screenshot_1',
    'Screenshot-2026-04-29-at-3.32.09-PM.png',
    'Screenshot-2026-04-29-at-3.32.03-PM_maxWidth_3000_quality_95.jpg',
    'Screenshot%20from%202026-04-29%2012-00-00.png',
    'Screenshot (12).png',
    'Screenshot_20240101-123456.png',
    'Screenshot_20240101_123456_Browser.jpg',
  ])('reports %s', async (name) => {
    expect((await run(name)).status).toBe('warn');
  });

  it('judges no address that ends without a file name', async () => {
    expect((await run('badge/image/', 'river-map.png')).status).toBe('pass');
    expect((await run('badge/image/')).status).toBe('not-measured');
  });
});
