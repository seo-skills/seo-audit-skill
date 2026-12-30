import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail, notMeasured } from '../define-rule.js';
import { isBotProtection } from '../../pages/bot-protection.js';

/**
 * Human-readable labels for common 4xx status codes, and for the 202 a bot
 * challenge comes with
 */
const CLIENT_ERROR_LABELS: Record<number, string> = {
  202: 'Accepted',
  400: 'Bad Request',
  401: 'Unauthorized',
  402: 'Payment Required',
  403: 'Forbidden',
  405: 'Method Not Allowed',
  406: 'Not Acceptable',
  407: 'Proxy Authentication Required',
  408: 'Request Timeout',
  409: 'Conflict',
  410: 'Gone',
  411: 'Length Required',
  412: 'Precondition Failed',
  413: 'Payload Too Large',
  414: 'URI Too Long',
  415: 'Unsupported Media Type',
  416: 'Range Not Satisfiable',
  418: "I'm a Teapot",
  422: 'Unprocessable Entity',
  423: 'Locked',
  429: 'Too Many Requests',
  451: 'Unavailable For Legal Reasons',
};

/** Whether the path itself holds an address, as a link with a second one pasted into it does */
function addressInPath(url: string): boolean {
  const path = url.replace(/^[a-z]+:\/\/[^/?#]*/i, '').split(/[?#]/)[0];
  return /https?(?::|%3A)(?:\/|%2F){1,2}/i.test(path);
}

/**
 * Rule: Check for 4xx client errors other than 404
 *
 * Non-404 client errors (401, 403, 410, 429, etc.) indicate access
 * restrictions, removed content, or rate limiting that can affect
 * crawlability and indexing in different ways than a standard 404.
 */
export const fourXxNon404Rule = defineRule({
  id: 'technical-4xx-non-404',
  name: '4xx Client Error Detection',
  description:
    'Checks for 4xx client errors other than 404 (e.g., 401, 403, 410, 429)',
  category: 'technical',
  weight: 8,
  run: async (context: AuditContext) => {
    const { statusCode } = context;
    const stopped = isBotProtection(context);

    // 404 is handled by other rules
    if (statusCode === 404) {
      return pass(
        'technical-4xx-non-404',
        'Page returns 404 (handled by dedicated 404 rules)',
        { statusCode }
      );
    }

    // Non-4xx status codes are not relevant to this rule
    if (statusCode >= 500 || (statusCode < 400 && !stopped)) {
      return pass(
        'technical-4xx-non-404',
        'No client error detected',
        { statusCode }
      );
    }

    const label = CLIENT_ERROR_LABELS[statusCode] || 'Client Error';

    // The answer is a protection service's, given to this audit: what the site
    // gives a visitor or a search engine is not known
    if (stopped) {
      return notMeasured(
        'technical-4xx-non-404',
        `Bot protection stopped this audit (${statusCode} ${label}): what visitors and search engines get here was not seen`,
        {
          statusCode,
          label,
          botProtection: true,
          fix: "Allow this audit's requests in the protection service and run it again; check in its log, or with a search engine's URL inspection, that it does not stop search engine crawlers too",
        },
        'could-not-verify'
      );
    }

    // A link written as `/blog/"https://...` asks for an address nobody published
    const wrongLink = addressInPath(context.url)
      ? 'Its path holds another address, usually a link written wrong (quotes, or two addresses in one href): correct the link that leads here first. '
      : '';

    // 401 Unauthorized - page requires authentication
    if (statusCode === 401) {
      return fail(
        'technical-4xx-non-404',
        `Page requires authentication (401 ${label})`,
        {
          statusCode,
          label,
          fix: 'Ensure public pages do not require authentication; if authentication is intentional, block the page from crawlers via robots.txt',
        }
      );
    }

    // 403 Forbidden - access denied
    if (statusCode === 403) {
      return fail(
        'technical-4xx-non-404',
        `Page is forbidden (403 ${label})`,
        {
          statusCode,
          label,
          fix: `${wrongLink}Check server permissions and access controls; if the page should be public, fix the configuration`,
        }
      );
    }

    // 410 Gone - permanently removed (warn, since it is intentional removal)
    if (statusCode === 410) {
      return warn(
        'technical-4xx-non-404',
        `Page is permanently gone (410 ${label})`,
        {
          statusCode,
          label,
          fix: 'Remove internal links pointing to this URL; 410 tells search engines the page is intentionally removed',
        }
      );
    }

    // 429 Too Many Requests - rate limited
    if (statusCode === 429) {
      return warn(
        'technical-4xx-non-404',
        `Rate limited (429 ${label})`,
        {
          statusCode,
          label,
          fix: 'The server is rate limiting requests; consider increasing rate limits for search engine crawlers or reduce crawl concurrency',
        }
      );
    }

    // All other 4xx errors
    return fail(
      'technical-4xx-non-404',
      `Page returned client error ${statusCode} ${label}`,
      {
        statusCode,
        label,
        fix: `${wrongLink}Investigate and resolve the client error; ensure the page returns a proper response for search engines`,
      }
    );
  },
});
