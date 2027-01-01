import type { AuditContext, RuleOptionValues } from '../../types.js';
import { defineRule, pass, warn, fail, notMeasured, readRuleOptions } from '../define-rule.js';
import { textIsInScript } from './utils/unread-page.js';
import {
  addressOf,
  areAlternates,
  ELIGIBILITY_RULE_OPTIONS,
  eligibilityFrom,
  listedUrls,
  nearDuplicateAnalysis,
  pageEligibility,
} from '../../site/groups.js';
import { MAX_WORDS, MIN_SHINGLES } from '../../site/near-duplicates.js';
import { nameable } from '../i18n/language-tag.js';

/** Similarity above which a page fails: near-duplicate content */
const DUPLICATE_THRESHOLD = 0.8;
/** Similarity above which a page warns: similar content */
const SIMILAR_THRESHOLD = 0.6;

/**
 * Rule: Detect near-duplicate content across the crawl
 *
 * Near-duplicate pages compete with each other for the same queries. Each
 * eligible page's main content (its first 500 words) is compared with every
 * other's through MinHash candidate pairs confirmed by exact Jaccard
 * similarity of word trigrams (see `site/near-duplicates.ts`). A page's
 * verdict comes from its most similar page; the finding lists every page
 * above the warning threshold. Versions of the page for other regions of its
 * language, linked with hreflang, are meant to read the same: they are listed
 * apart and no verdict comes from them.
 */
export const duplicateNearRule = defineRule({
  id: 'content-duplicate-near',
  name: 'Near-Duplicate Content',
  description: 'Detects near-duplicate content across crawled pages using trigram similarity',
  category: 'content',
  weight: 7,
  options: {
    ...ELIGIBILITY_RULE_OPTIONS,
    fail_threshold: {
      type: 'number',
      default: DUPLICATE_THRESHOLD,
      min: 0.5,
      max: 1,
      description: 'Fail above this similarity (0 to 1)',
    },
    warn_threshold: {
      type: 'number',
      default: SIMILAR_THRESHOLD,
      min: 0.5,
      max: 1,
      description: 'Warn above this similarity (0 to 1)',
    },
  },
  run: async (context: AuditContext, options?: RuleOptionValues) => {
    const { url } = context;
    const opts = readRuleOptions(duplicateNearRule, options);
    const eligibility = eligibilityFrom(opts);
    const failAbove = opts.fail_threshold as number;
    const warnAbove = Math.min(opts.warn_threshold as number, failAbove);

    if (!context.site?.pages) {
      return notMeasured(
        'content-duplicate-near',
        'Near-duplicate detection needs other pages to compare against - run with --crawl',
        undefined,
        'needs-crawl'
      );
    }

    const site = context.site;
    const eligible = pageEligibility(site, url, eligibility);
    if (!eligible.eligible) {
      return notMeasured('content-duplicate-near', `Not compared: ${eligible.reason}`, undefined, 'not-compared');
    }

    if (textIsInScript(context.$)) {
      return notMeasured('content-duplicate-near', "Not compared: a script writes this page's text, and pages are compared in the HTML", undefined, 'not-compared');
    }

    const self = site.pages!.get(site.normalize(url));
    if (!self?.shingles || self.shingles.length < MIN_SHINGLES) {
      return pass('content-duplicate-near', 'Page has insufficient content for near-duplicate detection', {
        url,
        reason: 'skipped',
      });
    }

    const analysis = nearDuplicateAnalysis(site, eligibility, warnAbove);
    if (analysis.kind === 'too-many-candidates') {
      return notMeasured(
        'content-duplicate-near',
        `Too many similar pages to compare (${analysis.candidatePairs.toLocaleString('en-US')} candidate pairs); run a smaller crawl or narrow it with include/exclude`,
        { url },
        'could-not-verify'
      );
    }

    const similar = analysis.similar.get(site.normalize(url)) ?? { nearest: [], count: 0, versions: undefined };
    const highest = similar.nearest[0];
    const nearestAddress = highest && addressOf(site, highest.url);
    // Further down the two may have nothing in common
    const startOnly = highest !== undefined && [self.wordCount, site.pages!.get(highest.url)?.wordCount].some((words) => (words ?? 0) > MAX_WORDS);
    const compared = startOnly ? `, comparing the first ${MAX_WORDS} words of each` : '';
    const details = {
      url,
      highestSimilarity: highest ? Math.round(highest.similarity * 100) / 100 : 0,
      mostSimilarUrl: nearestAddress ?? null,
      similarUrls: listedUrls(site, similar.nearest.map((p) => p.url)).urls,
      // One per URL above, in the same order
      similarities: similar.nearest.map((p) => Math.round(p.similarity * 100) / 100),
      similarCount: similar.count,
      ...(similar.versions && { regionalVersions: listedUrls(site, similar.versions).urls }),
      ...(startOnly && { comparedWords: MAX_WORDS }),
      thresholds: { duplicate: failAbove, similar: warnAbove },
    };

    // Two language versions with the same text: one of them was not translated
    const language = (lang?: string) => lang?.trim().toLowerCase().split(/[-_]/)[0] || undefined;
    const own = language(self.lang);
    const other = highest && language(site.pages!.get(highest.url)?.lang);
    const alternates = highest !== undefined && areAlternates(site, url, highest.url);
    const mixed = own && other && own !== other;
    const shared = `This page says it is in ${nameable(own, 'one language')} and the other in ${nameable(other || undefined, 'another')}, yet they share most of their text: translate the one that is not in its language.`;
    const untranslated = mixed
      ? alternates
        ? shared
        : `${shared} If both are meant to read the same, link them with hreflang or a canonical.`
      : alternates
        ? 'The two are linked with hreflang, but not as versions of one language for different regions. If they are for different languages, translate the one that is not in its language. If both are for one language, list both on both pages, each with a code of that language and its own region (en-GB, en-US): such versions may share their text. If they are one page at two addresses, redirect one to the other or name one as canonical on both.'
        : undefined;
    // Linked versions are swapped for each other in results, so they do not compete
    const untranslatedImpact = alternates
      ? `A search engine treats language versions whose main content is not translated as duplicates${mixed ? ', and a visitor who is sent to one reads a page in another language' : ''}`
      : undefined;

    if (highest && highest.similarity > failAbove) {
      return fail(
        'content-duplicate-near',
        `Near-duplicate content detected: ${Math.round(highest.similarity * 100)}% similar to ${nearestAddress}${compared}`,
        {
          ...details,
          impact: untranslatedImpact ?? 'Near-duplicate pages compete for the same queries, and a search engine may rank a different one than you intend',
          recommendation:
            untranslated ??
            'Consolidate similar pages, differentiate their content significantly, or use canonical tags to indicate the preferred version.',
        }
      );
    }

    if (highest) {
      return warn(
        'content-duplicate-near',
        `Similar content detected: ${Math.round(highest.similarity * 100)}% similar to ${nearestAddress}${compared}`,
        {
          ...details,
          impact: untranslatedImpact ?? 'Highly similar content may compete with itself in search rankings',
          recommendation:
            untranslated ??
            'Review both pages and differentiate their content, titles, and meta descriptions to target different search intents.',
        }
      );
    }

    return pass(
      'content-duplicate-near',
      similar.versions ? 'Only the versions of this page for other regions, linked with hreflang, share its text' : 'Content is sufficiently unique',
      details
    );
  },
});
