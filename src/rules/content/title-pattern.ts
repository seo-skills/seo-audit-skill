import { finalUrlOf } from '../../crawler/url-filter.js';
import { isHomepageUrl } from './page-kind.js';
import { forwardsTo } from './utils/unread-page.js';
import type { AuditContext } from '../../types.js';
import { defineRule, notMeasured, pass, warn } from '../define-rule.js';
import { DOCUMENT_TITLE } from '../document-title.js';
import { visibleText } from '../a11y/visible-text.js';
import { noPageHere, oncePerCrawl } from '../../site/groups.js';
import { redirectsTo } from '../../site/redirect-aliases.js';

const MIN_TITLES = 4;
const DOMINANT_SHARE = 0.6;
const SEPARATOR = /\s+[|\-–—•·»›]\s+/;

function suffixOf(title: string): string | null {
  const parts = title.split(SEPARATOR);
  if (parts.length < 2) return null;
  const tail = parts[parts.length - 1].trim();
  if (tail.length < 2 || tail.length > 40) return null;
  return tail.toLowerCase();
}

/** How the crawl's titles end: how many there are, and the most common suffix */
const titleEndings = oncePerCrawl((site) => {
  let titles = 0;
  const counts = new Map<string, number>();
  for (const [url, info] of site.pages ?? []) {
    // The title of a URL that redirects is that of the page it leads to, counted there; an
    // error page's is the server's
    if (!info.title || redirectsTo(site, url) !== undefined || noPageHere(site, url) !== undefined) continue;
    titles++;
    const suffix = suffixOf(info.title);
    if (suffix) counts.set(suffix, (counts.get(suffix) ?? 0) + 1);
  }
  let dominant: string | null = null;
  let dominantCount = 0;
  for (const [suffix, count] of counts) {
    if (count > dominantCount) {
      dominant = suffix;
      dominantCount = count;
    }
  }
  return { titles, dominant, dominantCount };
});

/**
 * Rule: Title template outlier
 *
 * Most sites end titles the same way. A page that drops the shared suffix
 * is usually a template that was not applied. Fewer than four titles is
 * not a pattern.
 */
export const titlePatternRule = defineRule({
  id: 'content-title-pattern',
  name: 'Title Template',
  description: 'Checks that the page title follows the suffix most of the site uses',
  category: 'content',
  weight: 3,
  run: (context: AuditContext) => {
    const site = context.site;
    const pages = site?.pages;
    if (!pages || site.pageCount < MIN_TITLES) {
      return notMeasured(
        'content-title-pattern',
        'A title template needs a crawl of at least four titled pages', undefined, 'needs-crawl'
      );
    }

    const missing = noPageHere(site, context.url);
    if (missing !== undefined) return notMeasured('content-title-pattern', `Not judged: ${missing}`, undefined, 'not-compared');

    const page = redirectsTo(site, context.url);
    if (page !== undefined) {
      return notMeasured('content-title-pattern', `Not compared: redirects to ${page}`, undefined, 'not-compared');
    }

    const target = forwardsTo(context);
    if (target !== null) {
      return notMeasured('content-title-pattern', `Not compared: forwards to ${target} at once`, undefined, 'not-compared');
    }

    const { titles, dominant, dominantCount } = titleEndings(site);
    if (titles < MIN_TITLES) {
      return pass('content-title-pattern', 'Fewer than four titles to infer a template', { titles });
    }
    if (!dominant || dominantCount / titles < DOMINANT_SHARE) {
      return pass('content-title-pattern', 'Titles do not share one suffix', { titles });
    }

    const own = pages.get(site.normalize(context.url))?.title
      ?? visibleText(context.$(DOCUMENT_TITLE).first().text().replace(/\s+/g, ' '));
    if (!own) {
      return pass('content-title-pattern', 'This page has no title to compare', { dominant });
    }

    // A homepage usually leads with the brand instead of ending with it
    if (isHomepageUrl(finalUrlOf(context))) {
      return pass('content-title-pattern', 'The homepage title is not held to the suffix', { dominant });
    }

    const ownSuffix = suffixOf(own);
    if (ownSuffix === dominant || own.trim().toLowerCase() === dominant) {
      return pass('content-title-pattern', `Title follows the site suffix "${dominant}"`, {
        dominant,
      });
    }

    // A title that names the site in another place carries the brand already
    if (own.toLowerCase().includes(dominant)) {
      return pass('content-title-pattern', `Title names "${dominant}" itself`, { dominant });
    }

    return warn(
      'content-title-pattern',
      `Title does not use the site suffix "${dominant}" shared by ${dominantCount} pages`,
      {
        title: own,
        dominant,
        dominantCount,
        recommendation: `End the title with the same separator and "${dominant}" the rest of the site uses, or drop the suffix everywhere.`,
      }
    );
  },
});
