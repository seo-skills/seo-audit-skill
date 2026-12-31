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
 * | `robots-txt-error`     | robots.txt answers 5xx or 429. Google then holds back from the whole site. A 404 is not one: no robots.txt allows everything (https://developers.google.com/search/docs/crawling-indexing/robots/robots_txt) |
 * | `sitemap-not-found`    | robots.txt names a sitemap that is not there, or a web page answers in its place. A site without any sitemap is not one: a sitemap is optional (https://developers.google.com/search/docs/crawling-indexing/sitemaps/overview) |
 * | `sitemap-unreadable`   | A sitemap is there and cannot be read |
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

/** What the list is, in the words every report uses */
export const BLOCKERS_NOTE = 'These stand in the way of crawling or indexing the site, whatever their points.';

const numberIn = (details: RuleResult['details'], key: string): number | undefined => {
  const value = details?.[key];
  return typeof value === 'number' ? value : undefined;
};

interface RuleCondition {
  id: string;
  ruleId: string;
  holds: (result: RuleResult) => boolean;
  effect: string;
  fix: string;
}

const RULES: readonly RuleCondition[] = [
  {
    id: 'robots-txt-error',
    ruleId: 'technical-robots-txt-exists',
    holds: ({ status, details }) => {
      const code = numberIn(details, 'statusCode') ?? 0;
      return status === 'fail' && (code >= 500 || code === 429);
    },
    effect: 'While robots.txt answers with a server error, Google holds back from crawling the site',
    fix: 'Make /robots.txt answer 200 with the file, or 404 when there is none',
  },
  {
    id: 'sitemap-not-found',
    ruleId: 'technical-sitemap-exists',
    // It warns only for one that robots.txt names, and fails for none at all too
    holds: ({ status, details }) => status === 'warn' || (status === 'fail' && Array.isArray(details?.['htmlPages'])),
    effect: 'Search engines get no list of pages from it',
    fix: 'Serve the sitemap as XML at the address robots.txt names, or correct that address',
  },
  {
    id: 'sitemap-unreadable',
    ruleId: 'technical-sitemap-valid',
    // With a count of its entries, what it warns of is in a sitemap that was read
    holds: ({ status, details }) => status === 'fail' || (status === 'warn' && numberIn(details, 'urlCount') === undefined),
    effect: 'Search engines cannot read the pages it lists',
    fix: 'Generate the sitemap again and check that it opens as valid XML',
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
  const byRule = RULES.flatMap(({ id, ruleId, holds, effect, fix }) => {
    for (const { results } of result.categoryResults) {
      const found = results.find((one) => one.ruleId === ruleId && !isIgnoredByConfig(one) && holds(one));
      if (found) return [{ id, ruleId, message: found.message, effect, fix }];
    }
    return [];
  });
  return [...caps, ...byRule];
}
