import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, notMeasured, notRecorded } from '../define-rule.js';
import { agree, counted, every } from '../count.js';

/**
 * Rule: Preconnect hints the page never uses (advisory)
 *
 * `<link rel="preconnect">` opens a connection before the page asks for
 * anything from that origin. The browser closes a connection that goes
 * unused for about 10 seconds, so a hint to an origin the page never
 * requests costs a DNS lookup, a TCP and a TLS handshake for nothing, and
 * competes with the connections the page does need (web.dev, "Establish
 * network connections early to improve perceived page speed",
 * https://web.dev/articles/preconnect-and-dns-prefetch; Lighthouse's
 * `uses-rel-preconnect` audit warns about the same hint).
 *
 * Read from the rendered DOM, so hints a script adds count, against every
 * origin the render started a request to. The network count does not see
 * requests from a web worker or from inside a frame from another site, so
 * the origins of the asset rows, which do include them, count as well.
 */
export const preconnectUnusedRule = defineRule({
  id: 'perf-preconnect-unused',
  name: 'Unused Preconnect Hints',
  description: 'Warns when a preconnect hint names an origin the page never requests',
  category: 'perf',
  weight: 3,
  advisory: true,
  requiresRender: true,
  run: (context: AuditContext) => {
    const ledger = context.resourceLedger;
    if (!ledger) {
      return notMeasured(
        'perf-preconnect-unused',
        notRecorded('the origins the page requests'),
        undefined,
        'unsupported'
      );
    }

    const $ = context.rendered$ ?? context.$;
    const hinted = new Set<string>();
    $('link[rel~="preconnect" i]').each((_, element) => {
      const href = $(element).attr('href');
      if (!href) return;
      try {
        const url = new URL(href, context.url);
        if (url.protocol === 'http:' || url.protocol === 'https:') hinted.add(url.origin);
      } catch {
        // Not a URL: nothing to connect to, and not this rule's concern
      }
    });

    if (hinted.size === 0) {
      return pass('perf-preconnect-unused', 'The page has no preconnect hints', { preconnects: 0 });
    }

    const requested = new Set(ledger.origins);
    for (const asset of context.assets ?? []) {
      try {
        requested.add(new URL(asset.url).origin);
      } catch {
        // A row's URL is always absolute; nothing to add otherwise
      }
    }
    const unused = [...hinted].filter((origin) => !requested.has(origin));
    const details: Record<string, unknown> = { preconnects: hinted.size, requestedOrigins: ledger.origins.length };

    if (unused.length === 0) {
      return pass('perf-preconnect-unused', `${every(hinted.size, 'preconnect hint')} ${agree(hinted.size, 'names', 'name')} an origin the page requests`, details);
    }
    // Past the cap on recorded origins, a hint may have been used after all
    if (ledger.originsTruncated) {
      return notMeasured(
        'perf-preconnect-unused',
        `The page reached more origins than the render records, so ${counted(unused.length, 'preconnect hint')} could not be checked`,
        { ...details, unchecked: unused },
        'could-not-verify'
      );
    }
    return warn(
      'perf-preconnect-unused',
      `${counted(unused.length, 'preconnect hint')} ${agree(unused.length, 'names', 'name')} an origin the page did not request in this load: ${unused.join(', ')}`,
      { ...details, unused, recommendation: 'Remove the hint if the pages that share this template show the same; one load can end before a late request, so a single page alone is no proof' }
    );
  },
});
