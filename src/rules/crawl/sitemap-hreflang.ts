import type { AuditContext, SitemapEntry } from '../../types.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';
import { hreflangRegionIssue, isHreflangCode } from '../i18n/language-tag.js';

const ID = 'crawl-sitemap-hreflang';
const LISTED = 10;

type Problem = 'invalid-code' | 'region-not-a-country' | 'not-absolute' | 'not-in-sitemap' | 'no-return-link';

interface Finding {
  hreflang: string;
  href: string;
  problem: Problem;
}

/** How a single-page audit matches sitemap URLs: host case, fragment and a trailing slash do not count */
function plainKey(url: string): string {
  const parsed = new URL(url);
  parsed.hash = '';
  if (parsed.pathname.length > 1 && parsed.pathname.endsWith('/')) parsed.pathname = parsed.pathname.slice(0, -1);
  return parsed.href;
}

/** A sitemap URL's key, or null when it is not an absolute URL */
function keyOf(url: string, key: (url: string) => string): string | null {
  try {
    new URL(url);
    return key(url);
  } catch {
    return null;
  }
}

/**
 * Every run's pages share one entries array, so the lookup by URL is built
 * once per run and dropped with the run's entries.
 */
const indexes = new WeakMap<SitemapEntry[], { key: (url: string) => string; byUrl: Map<string, SitemapEntry> }>();

function indexFor(entries: SitemapEntry[], key: (url: string) => string): Map<string, SitemapEntry> {
  const known = indexes.get(entries);
  if (known && known.key === key) return known.byUrl;
  const byUrl = new Map<string, SitemapEntry>();
  for (const entry of entries) {
    const k = keyOf(entry.loc, key);
    if (k === null) continue;
    // A URL listed twice (a plain sitemap and an hreflang one) keeps the entry with alternates
    const seen = byUrl.get(k);
    if (!seen || (!seen.alternates && entry.alternates)) byUrl.set(k, entry);
  }
  indexes.set(entries, { key, byUrl });
  return byUrl;
}

function describe(finding: Finding): string {
  const { hreflang, href } = finding;
  switch (finding.problem) {
    case 'invalid-code':
      return `"${hreflang}" is not an hreflang code`;
    case 'region-not-a-country':
      return `the region in "${hreflang}" is not a country code`;
    case 'not-absolute':
      return `the ${hreflang} alternate "${href}" is not a full URL`;
    case 'not-in-sitemap':
      return `the ${hreflang} alternate ${href} has no <url> entry of its own`;
    case 'no-return-link':
      return `the ${hreflang} alternate ${href} does not list this page back`;
  }
}

/**
 * Rule: the hreflang alternates in this page's sitemap entry hold together
 *
 * Google accepts hreflang in the XML sitemap as `<xhtml:link
 * rel="alternate">` children of each `<url>`, and asks that every alternate
 * has its own `<url>` entry listing the same set (Google Search Central,
 * "Tell Google about localized versions of your page"). This reads the
 * audited page's own entry and checks each alternate: a valid code whose
 * region is a country, a full URL, its own entry in the sitemap, and that
 * entry naming this page in return.
 *
 * The scored hreflang rules read only the HTML; this is the one rule that
 * reads the sitemap's alternates.
 */
export const sitemapHreflangRule = defineRule({
  id: ID,
  name: 'Sitemap Hreflang Alternates',
  description: "Checks the hreflang alternates in this page's sitemap entry: valid codes, full URLs, listed in the sitemap, and linking back",
  category: 'crawl',
  weight: 4,
  advisory: true,
  run: (context: AuditContext) => {
    const entries = context.sitemapEntries;
    if (entries === undefined) {
      return notMeasured(ID, 'The sitemap was not read in this run', undefined, 'could-not-verify');
    }
    const key = context.site?.normalize ?? plainKey;
    const byUrl = indexFor(entries, key);
    const ownKey = keyOf(context.url, key);
    const own = ownKey === null ? undefined : byUrl.get(ownKey);
    if (!own) {
      return notMeasured(ID, 'This page is not listed in the sitemap that was read', undefined, 'not-applicable');
    }
    if (!own.alternates) {
      return notMeasured(ID, "This page's sitemap entry lists no hreflang alternates", undefined, 'not-applicable');
    }

    // Read only in part, a missing entry may sit in a sitemap that was not read
    const complete = context.sitemapComplete !== false;
    const findings: Finding[] = [];
    let unknown = 0;
    for (const { hreflang, href } of own.alternates) {
      if (!isHreflangCode(hreflang.trim())) {
        findings.push({ hreflang, href, problem: 'invalid-code' });
      } else if (hreflangRegionIssue(hreflang.trim())) {
        findings.push({ hreflang, href, problem: 'region-not-a-country' });
      }
      const targetKey = keyOf(href, key);
      if (targetKey === null) {
        findings.push({ hreflang, href, problem: 'not-absolute' });
        continue;
      }
      if (targetKey === ownKey) continue;
      const target = byUrl.get(targetKey);
      if (!target) {
        if (complete) findings.push({ hreflang, href, problem: 'not-in-sitemap' });
        else unknown++;
        continue;
      }
      const linksBack = (target.alternates ?? []).some((back) => keyOf(back.href, key) === ownKey);
      if (!linksBack) findings.push({ hreflang, href, problem: 'no-return-link' });
    }

    const details = {
      alternates: own.alternates.length,
      ...(unknown > 0 && { notCheckedSitemapPartial: unknown }),
    };
    if (findings.length === 0) {
      return pass(ID, `The ${own.alternates.length} hreflang alternate(s) in this page's sitemap entry hold together`, details);
    }
    return warn(
      ID,
      `${findings.length} hreflang problem(s) in this page's sitemap entry; first, ${describe(findings[0])}`,
      {
        ...details,
        problems: findings.slice(0, LISTED),
        recommendation: 'Give every alternate its own <url> entry that lists the same set of alternates, with full URLs and valid codes.',
      }
    );
  },
});
