import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail, notMeasured } from '../define-rule.js';
import { NOT_SHOWN, searchAddress } from './search-address.js';
import { writtenSiteUrls } from './written-urls.js';
import { agree, counted } from '../count.js';

const PARAMS_GOOD = 2;

const PARAMS_WARN = 5;

export const parametersRule = defineRule({
  id: 'url-parameters',
  name: 'Excessive URL Parameters',
  description:
    'Checks for excessive query parameters that can fragment crawl budget and dilute page authority',
  category: 'url',
  weight: 5,
  run: async (context: AuditContext) => {
    const { url } = context;

    try {
      const urlObj = new URL(url);
      const params = urlObj.searchParams;
      const paramNames = Array.from(params.keys());
      const paramCount = paramNames.length;

      const details = {
        url,
        parameterCount: paramCount,
        parameters: paramNames,
      };

      const questionMarkCount = (url.match(/\?/g) || []).length;

      const uniqueNames = new Set(paramNames);
      const repetitiveNames = [
        ...new Set(
          paramNames.filter((name) => paramNames.indexOf(name) !== paramNames.lastIndexOf(name))
        ),
      ];

      if (questionMarkCount > 1 || repetitiveNames.length > 0) {
        const issues: string[] = [];
        if (questionMarkCount > 1) {
          issues.push(`query string contains ${questionMarkCount} '?' characters`);
        }
        if (repetitiveNames.length > 0) {
          issues.push(`repetitive ${agree(repetitiveNames.length, 'parameter', 'parameters')}: ${repetitiveNames.join(', ')}`);
        }

        return warn(
          'url-parameters',
          `URL query string is malformed: ${issues.join('; ')}`,
          {
            ...details,
            questionMarkCount,
            repetitiveParameters: repetitiveNames,
            uniqueParameterCount: uniqueNames.size,
            fix: 'Fix the query string: join values of repeated parameters and ensure only one \'?\' separates the path from the query',
          }
        );
      }

      // How many are too many is asked of the address a search result shows
      const address = searchAddress(context);
      const judgedNames = address === undefined ? [] : Array.from(new URL(address).searchParams.keys());
      const judged = judgedNames.length;
      const subject = address !== undefined && address !== url ? 'Canonical URL' : 'URL';
      if (subject === 'Canonical URL') Object.assign(details, { canonicalUrl: address, canonicalParameterCount: judged });

      if (judged <= PARAMS_GOOD) {
        // The site's own links, as written. A crawl sorts every URL's
        // parameters and re-encodes a second '?', so the query string a page
        // was fetched under no longer shows these mistakes; its links do.
        const malformedLinks = writtenSiteUrls(context)
          .linked.map((href) => ({ url: href, issues: malformedQuery(href) }))
          .filter((entry) => entry.issues.length > 0);
        if (malformedLinks.length > 0) {
          return warn(
            'url-parameters',
            `${counted(malformedLinks.length, 'internal link')} ${agree(malformedLinks.length, 'has', 'have')} a malformed query string: ${malformedLinks[0].issues.join('; ')}`,
            {
              ...details,
              malformedLinkCount: malformedLinks.length,
              malformedLinks: malformedLinks.slice(0, 10),
              fix: 'Fix the links\' query strings: join values of repeated parameters and ensure only one \'?\' separates the path from the query',
            }
          );
        }

        if (address === undefined && paramCount > PARAMS_GOOD) {
          return notMeasured('url-parameters', NOT_SHOWN, details, 'not-applicable');
        }

        const shown = address === undefined ? paramCount : judged;
        return pass(
          'url-parameters',
          shown === 0
            ? `${subject} has no query parameters`
            : `${subject} has ${counted(shown, 'query parameter')} (acceptable)`,
          details
        );
      }

      if (judged <= PARAMS_WARN) {
        return warn(
          'url-parameters',
          `${subject} has ${judged} query parameters: ${judgedNames.join(', ')}`,
          {
            ...details,
            fix: 'Reduce query parameters or use canonical tags to consolidate variations',
          }
        );
      }

      return fail(
        'url-parameters',
        `${subject} has ${judged} query parameters (exceeds ${PARAMS_WARN}): ${judgedNames.join(', ')}`,
        {
          ...details,
          fix: 'Reduce query parameters; point variations at a clean URL with a canonical tag',
        }
      );
    } catch {
      return pass('url-parameters', 'Could not parse URL', { url });
    }
  },
});

/**
 * What is wrong with a URL's query string, as written: the same parameter
 * name more than once, or more than one literal '?'. Empty when nothing is.
 */
function malformedQuery(url: string): string[] {
  const issues: string[] = [];
  const questionMarks = (url.match(/\?/g) || []).length;
  if (questionMarks > 1) issues.push(`query string contains ${questionMarks} '?' characters`);
  let names: string[];
  try {
    names = Array.from(new URL(url).searchParams.keys());
  } catch {
    return issues;
  }
  const repeated = [...new Set(names.filter((name) => names.indexOf(name) !== names.lastIndexOf(name)))];
  if (repeated.length > 0) issues.push(`repetitive ${agree(repeated.length, 'parameter', 'parameters')}: ${repeated.join(', ')}`);
  return issues;
}
