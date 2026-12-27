/** `include` and `exclude` patterns that can match no path, in the presets and in a user's file */
import { describe, expect, it } from 'vitest';
import { getDefaultConfig } from './defaults.js';
import { validateConfig } from './validator.js';
import { CONFIG_PRESETS, getPresetConfig } from './writer.js';
import { mergeConfigs } from './loader.js';
import { UrlFilter } from '../crawler/url-filter.js';
import { crawlerOptionsFor } from '../commands/crawl.js';

const warned = (exclude: string[]) =>
  validateConfig({ crawler: { exclude } }).warnings.filter(({ path }) => path.startsWith('crawler.exclude'));

describe('patterns that match nothing', () => {
  it.each(['*.pdf', 'blog/*', 'https://example.com/blog/**', ''])('warns about "%s"', (pattern) => {
    expect(warned([pattern])).toHaveLength(1);
  });

  it.each(['/blog/*', '**/*.pdf', '**', '*/feed', '?blog', '/**'])('says nothing about "%s"', (pattern) => {
    expect(warned([pattern])).toEqual([]);
  });

  it('suggests what was meant', () => {
    expect(warned(['*.pdf'])[0]!.message).toContain('Write "**/*.pdf"');
    expect(warned(['blog/*'])[0]!.message).toContain('Write "/blog/*"');
    expect(warned(['https://example.com/blog/**'])[0]!.message).toContain('Write "/blog/**"');
  });
});

describe('presets', () => {
  it.each(CONFIG_PRESETS)('%s has only patterns that can match', (preset) => {
    const paths = validateConfig(getPresetConfig(preset)).warnings.map(({ path }) => path);
    expect(paths.filter((path) => /clude\[/.test(path))).toEqual([]);
  });

  it('blog and ecommerce leave out PDF files', () => {
    for (const preset of ['blog', 'ecommerce'] as const) {
      const filter = new UrlFilter({ exclude: getPresetConfig(preset).crawler!.exclude! });
      expect(filter.shouldCrawl('https://example.com/products/guide.pdf')).toBe(false);
    }
  });

  it('ci leaves no gap between requests', () => {
    const { delayMs, perHostDelayMs } = crawlerOptionsFor(mergeConfigs(getDefaultConfig(), getPresetConfig('ci')), 10);
    expect([delayMs, perHostDelayMs]).toEqual([0, 0]);
  });
});
