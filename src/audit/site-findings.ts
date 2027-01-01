/**
 * Which rules answer for the site and not for the page they run on.
 *
 * Rules run page by page, so a rule that reads robots.txt or the sitemap gives
 * every page the same result. One URL that redirects in the sitemap then puts
 * an issue on every page of the crawl, and a comparison of two crawls called
 * all of them changed. A rule named here is compared once for the site instead
 * (`CrawlDiff.siteFindings()`) and never makes a page "changed". Nothing else
 * reads this list: results are stored, counted, scored and reported page by
 * page as before, and `compare --fail-on-new-issues` still sees them.
 *
 * The test for a place on it: run on any two pages of one host, the rule says
 * the same. A rule that reads the crawl to judge THIS page (its inlinks, its
 * duplicates, its own sitemap entry) is not on it; neither is one that reads
 * the page's response headers, however alike a site's headers are.
 * `site-findings.test.ts` runs every rule and fails when one is missing or does
 * not belong. Not the same set as `SITE_RULES`, which is about when a rule can run.
 *
 * Decided by rule id, so audits stored by any version compare the same way.
 */
export const SITE_FINDINGS = {
  // robots.txt
  'technical-robots-txt-exists': {},
  'technical-robots-txt-valid': { names: ['issues'] },
  'technical-robots-txt-redirects': {},
  'crawl-crawl-delay': {},
  'crawl-blocked-resources': {},
  'crawl-sitemap-in-robotstxt': {},
  'geo-ai-bot-access': {},
  'geo-content-signals': {},
  'geo-rsl-license': { names: ['broken'] },
  // The sitemaps, alone or against robots.txt and the pages of the crawl
  'technical-sitemap-exists': { names: ['missing'] },
  'technical-sitemap-valid': { names: ['issues', 'broken'] },
  'crawl-sitemap-domain': { names: ['invalidDomainUrls', 'httpUrls', 'otherHostFormUrls'] },
  'crawl-sitemap-url-limit': {},
  'crawl-sitemap-size-limit': {},
  'crawl-sitemap-duplicate-urls': { names: ['duplicates'] },
  'crawl-sitemap-cross-duplicates': { names: ['duplicateUrls'] },
  'crawl-sitemap-lastmod': { names: ['invalidDates', 'futureDates'] },
  'crawl-sitemap-disallowed': { names: ['disallowedUrls'] },
  'crawl-sitemap-non-200': { names: ['serverErrors', 'clientErrors', 'redirects', 'timedOutUrls'] },
  'crawl-sitemap-non-canonical': { names: ['canonicalisedUrls'] },
  'crawl-sitemap-orphan-urls': { names: ['orphanUrls'] },
  // One request to the site, whichever page asks
  'technical-404-page': {},
  'security-https-redirect': {},
  'security-ssl-expiry': {},
  'security-ssl-protocol': {},
  'geo-agents-md': {},
  'geo-markdown-response': {},
  // A page may link to the file, or name it in its Link header; whether the site has one is what is judged
  'geo-llms-txt': {},
  'geo-well-known': {},
  // All pages of the crawl held against each other, with one answer for all of them
  'crawl-canonical-form-drift': { names: ['otherHostPages'] },
  'eeat-nap-consistency': { names: ['issues'] },
} as const satisfies Readonly<Record<string, SiteFinding>>;

interface SiteFinding {
  /** The lists in a result's `details` that name what is wrong: URLs, or the problems themselves */
  names?: readonly string[];
}

export const isSiteFinding = (ruleId: string): boolean => Object.hasOwn(SITE_FINDINGS, ruleId);

/** One thing a site finding names: a URL mostly, with what is wrong with it */
export interface NamedItem {
  value: string;
  note?: string;
}

/** What a stored result of a site finding names, as many as the rule kept */
export function namedBy(ruleId: string, details: unknown): NamedItem[] {
  if (!isSiteFinding(ruleId) || typeof details !== 'object' || details === null) return [];
  const { names = [] }: SiteFinding = SITE_FINDINGS[ruleId as keyof typeof SITE_FINDINGS];
  return names.flatMap((name) => {
    const list = (details as Record<string, unknown>)[name];
    return Array.isArray(list) ? list.flatMap(itemOf) : [];
  });
}

function itemOf(entry: unknown): NamedItem[] {
  if (typeof entry === 'string') return [{ value: entry }];
  if (typeof entry !== 'object' || entry === null) return [];
  const { url, statusCode, canonical, sitemaps, problem } = entry as Record<string, unknown>;
  if (typeof url !== 'string') return [];
  if (typeof statusCode === 'number') return [{ value: url, note: `answers ${statusCode}` }];
  if (typeof canonical === 'string') return [{ value: url, note: `canonical ${canonical}` }];
  if (Array.isArray(sitemaps)) return [{ value: url, note: `in ${sitemaps.join(', ')}` }];
  if (typeof problem === 'string') return [{ value: url, note: problem }];
  return [{ value: url }];
}
