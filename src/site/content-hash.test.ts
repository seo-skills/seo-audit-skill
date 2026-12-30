import { describe, expect, it } from 'vitest';
import { hasContentHash } from './content-hash.js';

const named = (name: string) => hasContentHash(`https://example.com/assets/${name}`);

describe('hasContentHash', () => {
  it('knows the names build tools write', () => {
    for (const name of [
      'Brand-Bbl3T5xM.js', // Vite, Rollup
      'qr-generator-BuB2St-_.css', // the same, with a dash in the hash
      'SectionHeading--ot8wNt4.js',
      'Section-DEZihRuJ.js', // no digit in it
      'inter-latin.B9Sc2qKl.woff2', // Astro
      'chunk-7QWE3KLD.js', // esbuild
      'main.3f9c1a7e.css', // webpack
      'app.3f9c1a7e.min.js',
      'jquery.min.5790ead7ad3b.js', // Django
      '7049-6c8f7f84dcd8661c.js', // Next.js
      '83afe278b6a6bb3c-s.p.db206357.woff2',
      '2d7e30990bbc9063.js',
      'favicon-24f9fbe064118d58937932e73edafd1d50cb60f7bd84f52308382a309bc2d655.ico', // Rails
      '9ab1b058c2813a6f05c4fea394d112a2.jpg',
    ]) {
      expect(named(name), name).toBe(true);
    }
  });

  it('takes no word, date, version, size or id for a hash', () => {
    for (const name of [
      'app.js',
      'jquery-3.6.1.min.js',
      'bootstrap-4.4.1.min.css',
      'share-LinkedIn.js',
      'frame-iPhone15.js',
      'guide-HowToUse.js',
      'store-Web3Apps.js',
      'PaperMono-Variable.woff2',
      'home-2026-04.css',
      'report-20261229.js',
      'embed-1798490100000.js',
      'team-deadbeef.js',
      'photo-1024x768.png',
      'interview-lead-3x2.jpg',
      'files-for-free-3x2promo.jpg',
      'core-vitals-1-300x82.png',
      'create-new-link-1-1.png',
      'agency-photo.RTS7RT54.jpg', // a photo agency's number
      '11174124425_cf1829d8cc_k.jpg', // a photo host's id
      '6305ac93.jpg',
      '82ef96afd70b4315.jpg',
      '65a7c9ed4aa3adf8002dc4dd_example.jpeg', // a database record
      '65a7c9ed4aa3adf8002dc4dd.js',
      '3f2504e0-4f89-41d3-9a0c-0305e82c3301.js',
      '3f9c1a7e',
    ]) {
      expect(named(name), name).toBe(false);
    }
  });

  it('reads the name, not the folder or the query', () => {
    expect(hasContentHash('https://example.com/3f9c1a7e2b4d5f60/app.js')).toBe(false);
    expect(hasContentHash('https://example.com/app.js?v=3f9c1a7e')).toBe(false);
    expect(hasContentHash('https://example.com/app-3f9c1a7e.js?v=2')).toBe(true);
    expect(hasContentHash('not an address')).toBe(false);
  });
});
