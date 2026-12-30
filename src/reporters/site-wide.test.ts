import { describe, expect, it } from 'vitest';
import { siteWideKind } from './site-wide.js';

const counts = (ruleId: string, affectedPages: number, measuredPages: number) => ({ ruleId, affectedPages, measuredPages });

describe('siteWideKind', () => {
  it('says a check about the site is one finding, on however many pages it was read', () => {
    expect(siteWideKind(counts('crawl-sitemap-orphan-urls', 40, 40))).toBe('site');
  });
  it('says it is one per host when the other hosts of the crawl are without it', () => {
    expect(siteWideKind(counts('technical-404-page', 62, 658))).toBe('host');
  });
  it('says a finding is on every page checked', () => {
    expect(siteWideKind(counts('security-csp', 40, 40))).toBe('every-page');
  });
  it('says nothing when one page is without it, on a few pages, or on one page', () => {
    expect(siteWideKind(counts('security-csp', 39, 40))).toBeNull();
    expect(siteWideKind(counts('security-csp', 4, 4))).toBeNull();
    expect(siteWideKind(counts('crawl-sitemap-orphan-urls', 1, 1))).toBeNull();
    expect(siteWideKind(counts('security-csp', 12, 0))).toBeNull();
  });
});
