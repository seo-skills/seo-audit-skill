import type { AuditContext, ImageCheck, RuleOptionValues } from '../../types.js';
import { defineRule, pass, fail, notMeasured, readRuleOptions, withAllAddresses } from '../define-rule.js';
import { urlServiceFor } from '../../net/url-service.js';
import { SINGLE_PAGE_IMAGE_BUDGET_MS, checkImages, pageImages } from '../../site/image-checks.js';
import { agree, counted, every } from '../count.js';

const ID = 'images-broken';
/** Broken images the details list */
const LISTED = 10;

/** The run's image check, or this page's own when the rule is called alone */
export async function imageCheckFor(context: AuditContext, options?: RuleOptionValues): Promise<ImageCheck> {
  if (context.imageCheck) return context.imageCheck;
  const opts = readRuleOptions(brokenRule, options);
  return checkImages(urlServiceFor(context), [context], {
    maxPerPage: opts.max_per_page as number,
    maxUrls: opts.max_urls as number,
    budgetMs: SINGLE_PAGE_IMAGE_BUDGET_MS,
    ...(context.signal && { signal: context.signal }),
  });
}

/**
 * Rule: every image on the page loads
 *
 * The run asks each image URL once, before rules run (see
 * `site/image-checks.ts`); this rule reads its page's answers. An image that
 * is gone (404, 410, 5xx, a domain that does not resolve) or whose address
 * its server rejects (400) is broken, and so is one whose `srcset` or
 * `<picture>` makes screens load such a file in place of a good `src`. A
 * refusal (401, 403, 429) says nothing about visitors: it is counted and
 * changes nothing. No answer, after a second try, leaves open whether the image
 * loads, so the page does not pass. A page with images past the budget does not
 * pass; where only the other file of an image is past it, the result says so.
 */
export const brokenRule = defineRule({
  id: ID,
  name: 'No Broken Images',
  description: 'Checks that all images are accessible (no 404 errors)',
  category: 'images',
  weight: 15,
  options: {
    max_per_page: {
      type: 'number',
      default: 200,
      min: 1,
      max: 10000,
      description: 'Images of one page to check, the first in the document first; the rest are reported as not checked',
    },
    max_urls: {
      type: 'number',
      default: 5000,
      min: 0,
      max: 100000,
      description: 'Most unique images one crawl checks beyond the first 20 of each page',
    },
    max_seconds: {
      type: 'number',
      default: 10,
      min: 0,
      max: 3600,
      description: 'Longest a crawl goes on asking for the images beyond the first 20 of each page once those 20 are done, in seconds',
    },
  },
  run: async (context: AuditContext, options?: RuleOptionValues) => {
    if (context.images.length === 0) return pass(ID, 'No images found on page', { imageCount: 0 });

    const page = pageImages(await imageCheckFor(context, options), context.images);
    const details = {
      brokenCount: page.broken.length,
      checkedCount: page.checked,
      notCheckedCount: page.notChecked,
      unverifiedCount: page.unverified,
      ...(page.unanswered > 0 && { unansweredCount: page.unanswered }),
      ...(page.loadedNotChecked > 0 && { loadedNotCheckedCount: page.loadedNotChecked }),
      ...(page.narrowerNotChecked > 0 && { narrowerNotCheckedCount: page.narrowerNotChecked }),
      totalImages: context.images.length,
    };
    const aside =
      (page.loadedNotChecked > 0 ? `; for ${page.loadedNotChecked} only src was checked, not the file screens load (request budget)` : '') +
      (page.narrowerNotChecked > 0 ? `; for ${page.narrowerNotChecked} the narrower files small screens load were not asked for` : '');
    const unanswered = page.unanswered > 0 ? `; no server answered for ${page.unanswered} more` : '';
    const unread = page.notChecked > 0 ? `; ${page.notChecked} more ${agree(page.notChecked, 'was', 'were')} not checked (request budget)` : '';

    if (page.broken.length > 0) {
      const found = fail(ID, `Found ${counted(page.broken.length, 'broken image')} of ${page.checked} checked${unread}${unanswered}${aside}`, {
        ...details,
        brokenImages: page.broken.slice(0, LISTED).map((info) => ({
          src: info.url,
          status: info.status,
          ...(info.failure && { reason: info.failure }),
          // Screens load `src` for this one, which the page names in a srcset or a <picture>
          ...(page.imageOf.has(info.url) && { loadedFor: page.imageOf.get(info.url) }),
        })),
        suggestion: 'Fix or remove broken image references',
      });
      return withAllAddresses(found, page.broken.map(({ url }) => url), LISTED);
    }
    if (page.notChecked > 0) {
      return notMeasured(
        ID,
        `${page.notChecked} of ${counted(page.total, 'image')} ${agree(page.notChecked, 'was', 'were')} not checked (request budget); the ${page.checked} checked ${agree(page.checked, 'loads', 'load')}`,
        { ...details, suggestion: 'Raise max_per_page, max_urls or max_seconds under [rule_options."images-broken"]' },
        'could-not-verify'
      );
    }
    if (page.checked === 0 && page.unverified > 0) {
      return notMeasured(ID, `No image server answered for the ${counted(page.unverified, 'image')} on the page`, details, 'could-not-verify');
    }
    if (page.unanswered > 0) {
      return notMeasured(
        ID,
        `No server answered for ${page.unanswered} of ${counted(page.total, 'image')}; the ${page.checked} checked ${agree(page.checked, 'loads', 'load')}`,
        details,
        'could-not-verify'
      );
    }
    return pass(
      ID,
      `${every(page.checked, 'checked image')} ${page.checked === 1 ? 'is' : 'are'} accessible${page.unverified > 0 ? `; ${page.unverified} could not be verified` : ''}${aside}`,
      details
    );
  },
});
