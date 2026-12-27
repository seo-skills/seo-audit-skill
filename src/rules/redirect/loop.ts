import type { AuditContext } from '../../types.js';
import { defineRule, pass, fail, notMeasured } from '../define-rule.js';
import { agree, counted } from '../count.js';

/**
 * Redirect chain entry as provided by the crawler/fetcher.
 */
interface RedirectChainEntry {
  url: string;
  statusCode: number;
}

/**
 * Rule: Redirect Loop Detection
 *
 * Checks if the page's redirect chain contains a loop where the
 * same URL appears more than once. Redirect loops result in
 * ERR_TOO_MANY_REDIRECTS errors and make pages inaccessible
 * to both users and search engine crawlers.
 */
function normalizeChainUrl(url: string): string {
  try {
    return new URL(url).href;
  } catch {
    return url;
  }
}

export const redirectLoopRule = defineRule({
  id: 'redirect-loop',
  name: 'No Redirect Loops',
  description: 'Checks that the redirect chain does not contain loops',
  category: 'redirect',
  weight: 15,
  run: (context: AuditContext) => {
    const redirectChain = (context as AuditContext & { redirectChain?: RedirectChainEntry[] }).redirectChain;

    if (!redirectChain || redirectChain.length === 0) {
      // Not a pass: the fetcher follows redirects silently, so a page reached
      // through four hops is indistinguishable here from one reached directly.
      // Absent chain data means unmeasured, not "no redirects happened".
      return notMeasured('redirect-loop', 'Redirect chain was not recorded for this page');
    }

    const seenUrls = new Set<string>();
    const duplicates: string[] = [];

    for (const entry of redirectChain) {
      // Only the scheme and host are case-insensitive, and URL parsing already
      // lowercases them. Lowercasing the path as well turned a
      // case-normalizing 301 (/en-us -> /en-US) into a "loop".
      const normalizedUrl = normalizeChainUrl(entry.url);
      if (seenUrls.has(normalizedUrl)) {
        duplicates.push(entry.url);
      }
      seenUrls.add(normalizedUrl);
    }

    if (duplicates.length === 0) {
      return pass('redirect-loop', 'No redirect loop detected', {
        chainLength: redirectChain.length,
      });
    }

    return fail(
      'redirect-loop',
      `Redirect loop detected: ${counted(duplicates.length, 'URL')} ${agree(duplicates.length, 'appears', 'appear')} more than once in the chain`,
      {
        chainLength: redirectChain.length,
        duplicateUrls: duplicates,
        chain: redirectChain.map((entry) => ({
          url: entry.url,
          statusCode: entry.statusCode,
        })),
      }
    );
  },
});
