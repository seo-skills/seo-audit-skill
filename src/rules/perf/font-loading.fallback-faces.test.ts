import { describe, expect, it } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { fontLoadingRule } from './font-loading.js';

const run = (css: string, headers: Record<string, string> = {}, head = '') => fontLoadingRule.run(createTestContext(`${head}<style>${css}</style>`, { headers }));
const face = (rest: string) => `@font-face{font-family:Sample;${rest}}`;
const FILE = 'src:url(/fonts/sample.woff2)';
const PRELOAD = '<link rel="preload" as="font" href="/fonts/sample.woff2" crossorigin>';

describe('perf-font-loading asks a display value only of a face that loads a file', () => {
  it('leaves out a local fallback and a face with no address', async () => {
    const css = face('src:local("Arial"),local("Roboto");size-adjust:105%') + face('panose-1:2 4 5 3') + face(`${FILE};font-display:swap`);
    expect(await run(css, {}, PRELOAD)).toMatchObject({ status: 'pass', details: { fontFacesWithoutDisplay: 0 } });
  });

  it('still names a face with a file and no display value', async () => {
    expect((await run(face(FILE), {}, PRELOAD)).message).toBe('Font loading could be improved: 1 @font-face rule missing font-display');
  });

  it('says auto where the page says auto', async () => {
    const { status, message } = await run(face(`${FILE};font-display:auto`), {}, PRELOAD);
    expect(status).toBe('warn');
    expect(message).toContain('1 @font-face rule set to font-display: auto');
    expect(message).not.toContain('missing');
  });

  it('counts a preload in the Link header', async () => {
    const css = face(`${FILE};font-display:swap`);
    expect((await run(css)).message).toContain('No fonts are preloaded');
    expect(await run(css, { link: '</fonts/sample.woff2>; rel=preload; as="font"; crossorigin=""' })).toMatchObject({ status: 'pass', details: { totalFontLinks: 1 } });
    expect((await run(css, { link: '</hero.jpg>; rel=preload; as=image' })).message).toContain('No fonts are preloaded');
  });
});
