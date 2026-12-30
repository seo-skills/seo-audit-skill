import { describe, it, expect } from 'vitest';
import { compareRunProfiles, hasMaterialDifference } from './run-profile.js';
import type { AuditRunOptions } from '../types.js';

const base: AuditRunOptions = {
  crawl: false,
  maxPages: 10,
  concurrency: 3,
  measureCwv: true,
  mobile: false,
  simulateInteraction: false,
  categories: [],
  timeout: 30000,
};

describe('compareRunProfiles', () => {
  it('finds nothing when both runs were measured the same way', () => {
    expect(compareRunProfiles(base, { ...base })).toEqual([]);
  });

  it('catches the CLI-versus-desktop trap', () => {
    // The CLI measures Core Web Vitals by default; the desktop app does not.
    // Both write to the same history, so this is the realistic case.
    const differences = compareRunProfiles({ ...base, measureCwv: false }, base);

    expect(differences).toHaveLength(1);
    expect(differences[0]).toMatchObject({
      option: 'Core Web Vitals',
      previous: 'false',
      current: 'true',
      material: true,
    });
    expect(hasMaterialDifference(differences)).toBe(true);
  });

  it('reports coverage changes without calling them material', () => {
    // Crawling more pages changes how much was covered, not whether a check
    // could take a reading, so it does not move the score by itself.
    const differences = compareRunProfiles(base, { ...base, maxPages: 50 });

    expect(differences).toHaveLength(1);
    expect(differences[0]!.material).toBe(false);
    expect(hasMaterialDifference(differences)).toBe(false);
  });

  it('treats a category filter as material', () => {
    const differences = compareRunProfiles(base, { ...base, categories: ['core'] });
    expect(differences[0]).toMatchObject({ option: 'categories', previous: 'all', current: 'core' });
    expect(hasMaterialDifference(differences)).toBe(true);
  });

  it('says nothing when either audit predates the recorded profile', () => {
    // An unknown profile is not a known difference. Audits stored before 3.6.0
    // carry no run options, and inventing a warning for them would cry wolf on
    // every comparison against existing history.
    expect(compareRunProfiles(null, base)).toEqual([]);
    expect(compareRunProfiles(base, undefined)).toEqual([]);
    expect(compareRunProfiles(null, null)).toEqual([]);
  });

  it('reports several differences at once', () => {
    const differences = compareRunProfiles(base, {
      ...base,
      measureCwv: false,
      crawl: true,
      maxPages: 40,
    });
    expect(differences.map((d) => d.option).sort()).toEqual([
      'Core Web Vitals',
      'crawl mode',
      'page limit',
    ]);
  });

  it('treats a staging audit as material against a production one', () => {
    // The same noindex site scores 20 in production and its average in
    // staging. Reading that as a regression is the trap this module prevents.
    const differences = compareRunProfiles(base, { ...base, staging: true });
    expect(differences).toEqual([
      { option: 'staging mode', previous: 'false', current: 'true', material: true },
    ]);
  });

  it('reads an audit stored before staging existed as a production audit', () => {
    // Recorded only when set, so every older audit lacks the field. It must
    // not differ from a new production audit by "undefined".
    expect(compareRunProfiles(base, { ...base, staging: false })).toEqual([]);
  });
});

describe('compareRunProfiles: sitemap URL checks', () => {
  const crawlRun: AuditRunOptions = { ...base, crawl: true };

  it('calls turning them off material between two crawls', () => {
    const differences = compareRunProfiles({ ...crawlRun, checkSitemapUrls: true }, { ...crawlRun, checkSitemapUrls: false });
    expect(differences).toEqual([{ option: 'sitemap URL checks', previous: 'true', current: 'false', material: true }]);
  });

  it('reads a crawl stored before the checks existed as one that made none', () => {
    expect(compareRunProfiles(crawlRun, { ...crawlRun, checkSitemapUrls: false })).toEqual([]);
    expect(compareRunProfiles(crawlRun, { ...crawlRun, checkSitemapUrls: true })).toHaveLength(1);
  });

  it('leaves them out when either run was a single page: crawl mode already differs', () => {
    const differences = compareRunProfiles(base, { ...crawlRun, checkSitemapUrls: true });
    expect(differences.map((d) => d.option)).toEqual(['crawl mode']);
  });
});

describe('compareRunProfiles: what a crawl covered', () => {
  const crawlRun: AuditRunOptions = { ...base, crawl: true };

  it('says two crawls had another scope, and calls it material', () => {
    const wide = { ...crawlRun, includeSubdomains: true, excludeHosts: ['old.example.com'], maxPagesPerHost: 300 };
    expect(compareRunProfiles(crawlRun, wide)).toEqual([
      { option: 'subdomains crawled', previous: 'false', current: 'true', material: true },
      { option: 'hosts left out', previous: 'none', current: 'old.example.com', material: true },
      { option: 'pages per host', previous: '0', current: '300', material: false },
    ]);
    expect(compareRunProfiles(wide, { ...wide })).toEqual([]);
  });

  it('says one of them audited the pages only the sitemap lists', () => {
    expect(compareRunProfiles(crawlRun, { ...crawlRun, crawlSitemapUrls: true })).toMatchObject([{ option: 'sitemap URLs crawled as pages', material: true }]);
    expect(compareRunProfiles(crawlRun, { ...crawlRun, crawlSitemapUrls: false })).toEqual([]);
  });
});
