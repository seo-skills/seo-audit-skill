import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';
import { hreflangRegionIssue, isCountryCode, isTwoLetterLanguage, type HreflangRegionIssue } from './language-tag.js';
import { counted } from '../count.js';

const ID = 'i18n-hreflang-region';
/** Codes listed in the details; the count covers all of them */
const LISTED = 10;

/** `ba-el` read as country and language, the other way round: `el-BA`. Undefined when it cannot be that */
function turnedRound(code: string): string | undefined {
  const [first, second, ...rest] = code.split('-');
  return rest.length === 0 && second !== undefined && isCountryCode(first!) && isTwoLetterLanguage(second) ? `${second.toLowerCase()}-${first!.toUpperCase()}` : undefined;
}

/** What to write instead, in words, for one code */
function advice(code: string, issue: HreflangRegionIssue, href: string): string {
  const turned = turnedRound(code);
  // The address is built the same way, `/ba/el/`: country, then language
  if (turned && new RegExp(`/${code.replace('-', '/')}(?:[/?#]|$)`, 'i').test(href)) {
    return `the country stands before the language, as in the address; write ${turned}`;
  }
  if (turned && !issue.likely && !issue.grouping && !issue.privateUse) {
    return `${issue.region} is not an assigned country code; if the country was written first, write ${turned}, else use the country's ISO code or drop the region (${code.slice(0, 2)})`;
  }
  const withoutRegion = code.slice(0, code.length - issue.region.length - 1);
  if (issue.likely) return `${issue.region} is not a country code; write ${withoutRegion}-${issue.likely}`;
  if (issue.grouping) return `${issue.region} stands for a group of countries, not one; drop the region and write ${withoutRegion}`;
  if (issue.privateUse) return `${issue.region} is reserved for private use; use the country's ISO code or drop the region (${withoutRegion})`;
  return `${issue.region} is not an assigned country code; use the country's ISO code or drop the region (${withoutRegion})`;
}

/**
 * Rule: the region in each hreflang code is a real country
 *
 * Google reads the part after the language as an ISO 3166-1 alpha-2 country
 * code (Google Search Central, "Tell Google about localized versions of your
 * page"). `en-UK` and `en-EU` look right and are well-formed BCP 47, so the
 * format check in `i18n-hreflang` accepts them, but neither names a country
 * and Google skips the annotation. Regions are compared in any case.
 */
export const hreflangRegionRule = defineRule({
  id: ID,
  name: 'Hreflang Region Is a Country',
  description: 'Checks that the region part of each hreflang code is an assigned ISO 3166-1 country code',
  category: 'i18n',
  weight: 5,
  advisory: true,
  run: (context: AuditContext) => {
    const { $ } = context;
    const tags = $('link[rel="alternate"][hreflang]')
      .map((_, el) => ({ hreflang: ($(el).attr('hreflang') ?? '').trim(), href: $(el).attr('href') ?? '' }))
      .get();
    if (tags.length === 0) {
      return notMeasured(ID, 'No hreflang annotations on this page', undefined, 'not-applicable');
    }

    const wrong: Array<{ hreflang: string; href: string; fix: string }> = [];
    for (const tag of tags) {
      const issue = hreflangRegionIssue(tag.hreflang);
      if (issue) wrong.push({ hreflang: tag.hreflang, href: tag.href, fix: advice(tag.hreflang, issue, tag.href) });
    }

    if (wrong.length === 0) {
      return pass(ID, `Every region in the ${counted(tags.length, 'hreflang code')} is a country code`, { checked: tags.length });
    }
    const first = `"${wrong[0].hreflang}": ${wrong[0].fix}`;
    const message =
      wrong.length === 1
        ? `hreflang ${first}`
        : `${wrong.length} hreflang codes name a region that is not a country; first, ${first}`;
    return warn(ID, message, {
      checked: tags.length,
      wrongCount: wrong.length,
      codes: wrong.slice(0, LISTED),
      recommendation: 'Use an ISO 3166-1 country code after the language (en-GB, not en-UK), or the language alone when the page is not for one country.',
    });
  },
});
