// Regression: a "İ" before a script moved every later offset by one, so the
// scanner read "</script>" from its second character and reported text that
// closes <head> early on a valid Turkish page
import { describe, it, expect } from 'vitest';
import { scanSource } from './source-scanner.js';
import { scanHead } from './head-source.js';

describe('scanSource on text whose lowercase form is longer', () => {
  const html =
    '<html><head><title>İSTANBUL İÇİN İLK</title><SCRIPT>var a = "<div>";</SCRIPT>' +
    '<link rel="canonical" href="https://example.com/"></head><body></body></html>';

  it('keeps every end tag at its own offset', () => {
    const scanned = scanSource(html);
    for (const tag of scanned.tags) expect(html[tag.start]).toBe('<');
    expect(scanned.tags.filter((tag) => tag.name === 'script')).toHaveLength(2);
  });

  it('finds nothing that closes the head early', () => {
    expect(scanHead(html).headBreak).toBeNull();
  });
});
