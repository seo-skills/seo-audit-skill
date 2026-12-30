import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail, notMeasured } from '../define-rule.js';
import { NOT_SHOWN, shownAddress } from './search-address.js';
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

      const questionMarkCount = questionMarksIn(url);

      const uniqueNames = new Set(paramNames);
      const repetitiveNames = [
        ...new Set(
          paramNames.filter((name) => paramNames.indexOf(name) !== paramNames.lastIndexOf(name))
        ),
      ];

      if (questionMarkCount > 1 || repetitiveNames.length > 0) {
        const problems: string[] = [];
        if (questionMarkCount > 1) {
          problems.push(`URL query string is malformed: it contains ${questionMarkCount} '?' characters`);
        }
        if (repetitiveNames.length > 0) {
          problems.push(`URL ${repeats(repetitiveNames)}; ${ONE_VALUE_READ}`);
        }

        return warn(
          'url-parameters',
          problems.join('; '),
          {
            ...details,
            questionMarkCount,
            repetitiveParameters: repetitiveNames,
            uniqueParameterCount: uniqueNames.size,
            fix: queryFix(questionMarkCount > 1, repetitiveNames.length > 0),
          }
        );
      }

      // How many are too many is asked of the address a search result shows
      const { address, subject = 'URL' } = shownAddress(context) ?? {};
      const judgedNames = address === undefined ? [] : Array.from(new URL(address).searchParams.keys());
      const judged = judgedNames.length;
      if (subject === 'Canonical URL') Object.assign(details, { canonicalUrl: address, canonicalParameterCount: judged });
      if (subject === 'Final URL') Object.assign(details, { finalUrl: address, finalParameterCount: judged });

      if (judged <= PARAMS_GOOD) {
        // The site's own links, as written. A crawl sorts every URL's
        // parameters and re-encodes a second '?', so the query string a page
        // was fetched under no longer shows these mistakes; its links do.
        const malformedLinks = writtenSiteUrls(context)
          .linked.map((href) => ({ url: href, ...queryMistakes(href) }))
          .filter((entry) => entry.issues.length > 0);
        if (malformedLinks.length > 0) {
          // A second '?' is a mistake; a repeated parameter works, and is read in more than one way
          const broken = malformedLinks.filter((entry) => entry.questionMarks > 1);
          const repeating = malformedLinks.filter((entry) => entry.repeated.length > 0);
          const problems = [
            ...(broken.length > 0
              ? [`${counted(broken.length, 'internal link')} ${agree(broken.length, 'has', 'have')} a malformed query string: it contains ${broken[0].questionMarks} '?' characters`]
              : []),
            ...(repeating.length > 0
              ? [`${counted(repeating.length, 'internal link')} ${agree(repeating.length, 'repeats', 'repeat')} ${parameters(repeating[0].repeated)}; ${ONE_VALUE_READ}`]
              : []),
          ];
          return warn(
            'url-parameters',
            problems.join('; '),
            {
              ...details,
              malformedLinkCount: malformedLinks.length,
              malformedLinks: malformedLinks.slice(0, 10).map(({ url: href, issues }) => ({ url: href, issues })),
              fix: queryFix(broken.length > 0, repeating.length > 0),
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

const ONE_VALUE_READ = 'a search engine may read only one of the values';

const parameters = (names: string[]): string => `the ${agree(names.length, 'parameter', 'parameters')} (${names.join(', ')})`;
const repeats = (names: string[]): string => `repeats ${parameters(names)}`;

function queryFix(broken: boolean, repeated: boolean): string {
  return [
    ...(broken ? ["Leave only one '?' in the URL, between the path and the query"] : []),
    ...(repeated ? ['Send several values in one parameter (type=a,b), or leave such addresses out of the links search engines follow'] : []),
  ].join('. ');
}

/**
 * How many '?' a URL has, but for those of an address it carries as a value:
 * `/sign_in?return_to=/news?page=2`. A query may hold a '?' (RFC 3986, section
 * 3.4), and without this one the visitor would return to another page. In
 * `?a=1?b=2` two queries were joined.
 */
function questionMarksIn(url: string): number {
  const [address] = url.split('#');
  const at = address.indexOf('?');
  if (at === -1) return 0;
  return address
    .slice(at + 1)
    .split('&')
    .filter((pair) => !/^[^=?]*=(?:\/|%2F|https?(?::|%3A))/i.test(pair))
    .reduce((count, pair) => count + (pair.match(/\?/g)?.length ?? 0), 1);
}

interface QueryMistakes {
  /** Both, in words */
  issues: string[];
  questionMarks: number;
  repeated: string[];
}

/**
 * What stands out in a URL's query string, as written: a '?' where a
 * '&' belongs, which is a mistake, or the same parameter name more than once, which
 * some systems use for a list (`type[]=a&type[]=b`).
 */
function queryMistakes(url: string): QueryMistakes {
  const issues: string[] = [];
  const questionMarks = questionMarksIn(url);
  if (questionMarks > 1) issues.push(`query string contains ${questionMarks} '?' characters`);
  let names: string[];
  try {
    names = Array.from(new URL(url).searchParams.keys());
  } catch {
    return { issues, questionMarks, repeated: [] };
  }
  const repeated = [...new Set(names.filter((name) => names.indexOf(name) !== names.lastIndexOf(name)))];
  if (repeated.length > 0) issues.push(repeats(repeated));
  return { issues, questionMarks, repeated };
}
