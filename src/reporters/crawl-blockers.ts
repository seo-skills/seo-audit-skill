/**
 * What keeps a site from being crawled or indexed, whatever it is worth in
 * points. A robots.txt that answers 500 is one check of light weight, so in
 * the order of `fix-first.ts` it can come forty-fifth, and a reader who takes
 * the first ten never learns of it.
 *
 * The list is fixed, and a condition is on it for one reason: a search engine's
 * documentation says it stops the crawl, keeps the site out of the index, or
 * leaves a sitemap unread. Nothing is added by how many pages or points it has:
 *
 * | Id                     | Held by |
 * |------------------------|---------|
 * | `noindex`              | The cap of that name: the page audited, or a crawl's start page, is noindex for Google (https://developers.google.com/search/docs/crawling-indexing/block-indexing) |
 * | `robots-disallowed`    | The cap of that name: robots.txt keeps Googlebot from that page |
 * | `robots-txt-error`     | robots.txt answers 5xx. Google then holds back from the whole site. A 404 is not one: no robots.txt allows everything (https://developers.google.com/search/docs/crawling-indexing/robots/robots_txt). Nor is a 429: it can be meant for this audit alone, and is not measured. Audits of 9.0.0 and before stored it as a fail, and there it still is one |
 * | `sitemap-not-found`    | robots.txt, or a sitemap index, names a sitemap that is not there, or a web page answers in its place: one of several too. A site without any sitemap is not one: a sitemap is optional (https://developers.google.com/search/docs/crawling-indexing/sitemaps/overview) |
 * | `sitemap-unreadable`   | A sitemap is there and cannot be read: no sitemap, a damaged file, or XML that breaks off. One that is whole and empty can be read, and is not one |
 *
 * No start page error is here: a run whose start page answers 4xx or 5xx ends
 * with that error and has no report. Nor is what an audit could not verify,
 * which is listed as not measured. A cap that `--staging` waived is on purpose.
 *
 * Changes no score and no order: every one of these is also an ordinary
 * finding, or a cap, where it always was.
 */
import { hasScore, type CrawlBlocker, type RuleResult, type StoredAuditResult } from '../types.js';
import { isIgnoredByConfig } from '../rules/overrides.js';
import { brokenSitemapsMessage, CUT_OFF, DAMAGED_GZIP, missingSitemapsMessage, NESTED_INDEX, NO_SITEMAP, WEB_PAGE, type BrokenSitemap, type MissingSitemap } from '../shared/sitemap-faults.js';

/** What the list is, in the words every report uses */
export const BLOCKERS_NOTE = 'What search engines cannot crawl, index or read, whatever its points.';

const numberIn = (details: RuleResult['details'], key: string): number | undefined => {
  const value = details?.[key];
  return typeof value === 'number' ? value : undefined;
};

interface RuleCondition {
  id: string;
  ruleId: string;
  /** What it says when the condition holds, or null */
  says: (result: RuleResult, audit: StoredAuditResult) => string | null;
  effect: string;
  fix: string;
  /** Another fix, where that one does not suit what the result says */
  fixOf?: (result: RuleResult) => string | null;
}

/** What the run read of the Sitemap: lines in robots.txt; undefined when that check did not run */
function namesSitemaps(audit: StoredAuditResult): boolean | undefined {
  for (const { results, rules } of audit.categoryResults) {
    const id = 'crawl-sitemap-in-robotstxt';
    const one = results.find(({ ruleId }) => ruleId === id) ?? rules?.find(({ ruleId }) => ruleId === id)?.passSample;
    if (one) return (numberIn(one.details, 'sitemapDirectiveCount') ?? 0) > 0;
  }
  return undefined;
}

/** The sitemaps that are named and not there. Audits of 9.0.0 and before kept only the places they looked at */
function missingIn({ status, details }: RuleResult, audit: StoredAuditResult): MissingSitemap[] {
  if (status !== 'warn' && status !== 'fail') return [];
  if (Array.isArray(details?.['missing'])) return details['missing'] as MissingSitemap[];
  const strings = (key: string) => (Array.isArray(details?.[key]) ? (details[key] as string[]) : []);
  const places = strings('checkedLocations');
  // /sitemap.xml comes last as the guess, when the named ones are not there
  const named = places.length > 1 && places.at(-1)!.endsWith('/sitemap.xml') ? places.slice(0, -1) : places;
  const pages = strings('htmlPages');
  // It warned only for one that robots.txt names, and failed for none at all too
  if (status === 'fail' && (pages.length === 0 || (places.length <= 1 && namesSitemaps(audit) !== true))) return [];
  return named.map((url) => ({ url, ...(pages.includes(url) && { html: true as const }) }));
}

/** The problem of the sitemap that was judged, when it keeps the file from being read, and the others that cannot be read */
function brokenIn({ status, details, message }: RuleResult): BrokenSitemap[] {
  if (status !== 'warn' && status !== 'fail') return [];
  const others = Array.isArray(details?.['broken']) ? (details['broken'] as BrokenSitemap[]) : [];
  const issues = Array.isArray(details?.['issues']) ? (details['issues'] as string[]) : [];
  const about = (pattern: RegExp) => issues.some((issue) => pattern.test(issue));
  const problem = about(/^Missing closing/)
    ? CUT_OFF
    : // With a count of its entries, what it says is about a sitemap that was read
      numberIn(details, 'urlCount') !== undefined || (issues.length === 0 && others.length > 0 && !details?.['checkedUrls'])
      ? null
      : about(/HTML page/)
        ? WEB_PAGE
        : about(/gzip/)
          ? DAMAGED_GZIP
          : about(/valid XML$|root element/)
            ? NO_SITEMAP
            : status === 'warn'
              ? 'the server answers 200, and the file breaks off or is damaged'
              : // Whole, and with nothing in it
                about(/contains no </)
                ? null
                : message;
  const url = details?.['url'];
  return [...(problem ? [{ url: typeof url === 'string' ? url : 'of the site', problem }] : []), ...others];
}

const RULES: readonly RuleCondition[] = [
  {
    id: 'robots-txt-error',
    ruleId: 'technical-robots-txt-exists',
    says: ({ status, details, message }) => {
      const code = numberIn(details, 'statusCode') ?? 0;
      return status === 'fail' && (code >= 500 || code === 429) ? message : null;
    },
    effect: 'While robots.txt answers with a server error, Google holds back from crawling the site',
    fix: 'Make /robots.txt answer 200 with the file, or 404 when there is none',
  },
  {
    id: 'sitemap-not-found',
    ruleId: 'technical-sitemap-exists',
    says: (result, audit) => {
      const missing = missingIn(result, audit);
      return missing.length > 0 ? missingSitemapsMessage(missing) : null;
    },
    effect: 'Search engines get no list of pages from it',
    fix: 'Serve the sitemap as XML at the address that is named, or correct that address',
  },
  {
    id: 'sitemap-unreadable',
    ruleId: 'technical-sitemap-valid',
    says: (result) => {
      const broken = brokenIn(result);
      return broken.length > 0 ? brokenSitemapsMessage(broken) : null;
    },
    effect: 'Search engines can miss the pages it lists',
    fix: 'Generate the sitemap again and check that it opens as valid XML',
    fixOf: (result) => (brokenIn(result).every(({ problem }) => problem === NESTED_INDEX) ? 'List its sitemaps in the outer index, or name this one in robots.txt' : null),
  },
];

const CAPS: Readonly<Record<string, Pick<CrawlBlocker, 'ruleId' | 'effect' | 'fix'>>> = {
  noindex: {
    ruleId: 'core-robots-meta',
    effect: 'Google leaves the page out of its index',
    fix: 'Remove noindex from the robots meta tag and the X-Robots-Tag header, unless it is there on purpose',
  },
  'robots-disallowed': {
    ruleId: 'crawl-indexability-conflict',
    effect: 'Google cannot read the page, nor find other pages through it',
    fix: 'Remove or narrow the Disallow rule in robots.txt that matches the page, unless it is there on purpose',
  },
};

/** The conditions of the list that an audit found, live or stored, in the order of the list; empty when it found none */
export function crawlBlockers(result: StoredAuditResult): CrawlBlocker[] {
  if (!hasScore(result)) return [];
  const caps = (result.scoreCap?.caps ?? []).flatMap(({ id, reason }) => {
    const about = Object.hasOwn(CAPS, id) ? CAPS[id] : undefined;
    return about ? [{ id, message: reason, ...about }] : [];
  });
  const byRule = RULES.flatMap(({ id, ruleId, says, effect, fix, fixOf }) => {
    for (const { results } of result.categoryResults) {
      for (const one of results) {
        const message = one.ruleId === ruleId && !isIgnoredByConfig(one) ? says(one, result) : null;
        if (message !== null) return [{ id, ruleId, message, effect, fix: fixOf?.(one) ?? fix }];
      }
    }
    return [];
  });
  return [...caps, ...byRule];
}
