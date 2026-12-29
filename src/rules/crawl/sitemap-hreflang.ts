import type { AuditContext, SitemapEntry } from '../../types.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';
import { hreflangRegionIssue, isHreflangCode } from '../i18n/language-tag.js';
import { siteAddress } from '../../site/address-scheme.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { judgeRobotsTargets, siteOriginOf, TARGET_AGENT } from '../../crawler/robots.js';
import { counted } from '../count.js';

const ID = 'crawl-sitemap-hreflang';
const LISTED = 10;

type Problem = 'invalid-code' | 'region-not-a-country' | 'not-absolute' | 'not-in-sitemap' | 'no-return-link' | 'disallowed';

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

/** The origin of an absolute URL, or null */
function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/** A sitemap URL's key, http and https, and the site's host with and without www., read as one; or null when it is not an absolute URL */
function keyOf(url: string, key: (url: string) => string, home: string): string | null {
  try {
    new URL(url);
    return siteAddress(key(url), home);
  } catch {
    return null;
  }
}

/**
 * Every run's pages share one entries array, so the lookup by URL is built
 * once per run and dropped with the run's entries.
 */
const indexes = new WeakMap<SitemapEntry[], { key: (url: string) => string; home: string; byUrl: Map<string, SitemapEntry> }>();

function indexFor(entries: SitemapEntry[], key: (url: string) => string, home: string): Map<string, SitemapEntry> {
  const known = indexes.get(entries);
  if (known && known.key === key && known.home === home) return known.byUrl;
  const byUrl = new Map<string, SitemapEntry>();
  for (const entry of entries) {
    const k = keyOf(entry.loc, key, home);
    if (k === null) continue;
    // A URL listed twice (a plain sitemap and an hreflang one) keeps the entry with alternates
    const seen = byUrl.get(k);
    if (!seen || (!seen.alternates && entry.alternates)) byUrl.set(k, entry);
  }
  indexes.set(entries, { key, home, byUrl });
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
    case 'disallowed':
      return `the ${hreflang} alternate ${href} is disallowed by robots.txt`;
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
 * The page's entry is the one for the URL that served it, else the one it
 * was asked for. An alternate on another origin belongs to that site, whose
 * own sitemap this run did not read, so a missing entry for it is not
 * counted. An alternate on the site's origin that robots.txt disallows is
 * reported, judged as Googlebot reads the run's robots.txt: Google cannot
 * fetch it to confirm the pair.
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
    const siteOrigin = siteOriginOf(context);
    const byUrl = indexFor(entries, key, siteOrigin);
    // The served URL's entry first: a sitemap lists the address that answers
    const ownKeys = [finalUrlOf(context), context.url]
      .map((url) => keyOf(url, key, siteOrigin))
      .filter((k): k is string => k !== null);
    const ownKey = ownKeys.find((k) => byUrl.has(k));
    const own = ownKey === undefined ? undefined : byUrl.get(ownKey);
    if (!own) {
      return notMeasured(ID, 'This page is not listed in the sitemap that was read', undefined, 'not-applicable');
    }
    if (!own.alternates) {
      return notMeasured(ID, "This page's sitemap entry lists no hreflang alternates", undefined, 'not-applicable');
    }

    // Read only in part, a missing entry may sit in a sitemap that was not read
    const complete = context.sitemapComplete !== false;
    const robots = context.staging
      ? undefined
      : judgeRobotsTargets(
          context,
          own.alternates.map((alternate) => alternate.href).filter((href) => keyOf(href, key, siteOrigin) !== null),
          TARGET_AGENT
        );
    const disallowed = new Set(robots?.kind === 'judged' ? robots.blocked.map((entry) => entry.url) : []);
    const findings: Finding[] = [];
    let unknown = 0;
    let otherOrigin = 0;
    for (const { hreflang, href } of own.alternates) {
      if (!isHreflangCode(hreflang.trim())) {
        findings.push({ hreflang, href, problem: 'invalid-code' });
      } else if (hreflangRegionIssue(hreflang.trim())) {
        findings.push({ hreflang, href, problem: 'region-not-a-country' });
      }
      const targetKey = keyOf(href, key, siteOrigin);
      if (targetKey === null) {
        findings.push({ hreflang, href, problem: 'not-absolute' });
        continue;
      }
      if (ownKeys.includes(targetKey)) continue;
      if (disallowed.has(href)) findings.push({ hreflang, href, problem: 'disallowed' });
      const target = byUrl.get(targetKey);
      if (!target) {
        // Another site's alternate is listed in that site's own sitemap
        if (originOf(href) !== siteOrigin) otherOrigin++;
        else if (complete) findings.push({ hreflang, href, problem: 'not-in-sitemap' });
        else unknown++;
        continue;
      }
      const linksBack = (target.alternates ?? []).some((back) => ownKeys.includes(keyOf(back.href, key, siteOrigin) ?? ''));
      if (!linksBack) findings.push({ hreflang, href, problem: 'no-return-link' });
    }

    const details = {
      alternates: own.alternates.length,
      ...(unknown > 0 && { notCheckedSitemapPartial: unknown }),
      ...(otherOrigin > 0 && { otherOriginNotListed: otherOrigin }),
      ...(robots?.kind === 'unverified' && { robotsNotJudged: robots.message }),
    };
    if (findings.length === 0) {
      return pass(ID, `The ${counted(own.alternates.length, 'hreflang alternate')} in this page's sitemap entry ${own.alternates.length === 1 ? 'holds' : 'hold'} together`, details);
    }
    return warn(
      ID,
      `${counted(findings.length, 'hreflang problem')} in this page's sitemap entry${findings.length > 1 ? '; first, ' : ': '}${describe(findings[0])}`,
      {
        ...details,
        problems: findings.slice(0, LISTED),
        recommendation: 'Give every alternate its own <url> entry that lists the same set of alternates, with full URLs and valid codes.',
      }
    );
  },
});
