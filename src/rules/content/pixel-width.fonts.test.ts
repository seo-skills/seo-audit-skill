// Regression: titles and descriptions were measured at one font size, with
// narrow and wide letters counted like any other, so ordinary descriptions
// failed and long titles passed
import { describe, it, expect } from 'vitest';
import { createTestContext } from '../../testing/test-context.js';
import { estimatePixelWidth, DESCRIPTION_FONT_PX, TITLE_FONT_PX } from './utils/pixel-width.js';
import { titlePixelWidthRule } from './title-pixel-width.js';
import { descriptionPixelWidthRule } from './description-pixel-width.js';

const SENTENCE = 'Plan every order, return and refund from one place with tools made for small shops. ';
const text = (length: number) => SENTENCE.repeat(4).slice(0, length - 1).trimEnd().padEnd(length, 'n');
const page = (title: string, description: string) =>
  createTestContext(`<html><head><title>${title}</title><meta name="description" content="${description}"></head></html>`);

describe('estimatePixelWidth', () => {
  it('uses the width Arial gives each letter', () => {
    expect(estimatePixelWidth('iiii', 1000)).toBe(888);
    expect(estimatePixelWidth('WWWW', 1000)).toBe(3776);
    expect(estimatePixelWidth('é', 1000)).toBe(estimatePixelWidth('e', 1000));
    expect(estimatePixelWidth('漢字', 1000)).toBe(2000);
  });

  it('is wider at the title size than at the description size', () => {
    expect(estimatePixelWidth(SENTENCE, TITLE_FONT_PX)).toBeGreaterThan(estimatePixelWidth(SENTENCE, DESCRIPTION_FONT_PX));
  });
});

describe('the pixel-width rules', () => {
  it('pass a 140-character description, warn past 920px and fail past 990px', async () => {
    expect((await descriptionPixelWidthRule.run(page('T', text(140)))).status).toBe('pass');
    const wide = (letters: number) => 'n'.repeat(letters);
    expect((await descriptionPixelWidthRule.run(page('T', wide(118)))).status).toBe('pass');
    expect((await descriptionPixelWidthRule.run(page('T', wide(122)))).status).toBe('warn');
    expect((await descriptionPixelWidthRule.run(page('T', wide(130)))).status).toBe('fail');
    expect((await descriptionPixelWidthRule.run(page('T', text(200)))).status).toBe('fail');
  });

  it('pass a 55-character title and flag one of 80', async () => {
    expect((await titlePixelWidthRule.run(page(text(55), 'D'))).status).toBe('pass');
    expect((await titlePixelWidthRule.run(page(text(80), 'D'))).status).toBe('fail');
  });
});
