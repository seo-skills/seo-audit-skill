import type { AssetInfo, AuditContext, ResourceLedger } from '../../types.js';
import { defineRule, pass, warn, notMeasured, RENDER_NOT_REQUESTED } from '../define-rule.js';
import { sameSite, STATIC_TYPES } from '../../site/resources.js';

/**
 * An origin serving this many of the page's own static files over HTTP/1.x
 * is worth moving to HTTP/2 or HTTP/3, which carry them all on one
 * connection. The count, and leaving out localhost and other sites' files,
 * follow Chrome DevTools' "Modern HTTP" performance insight
 * (devtools-frontend, front_end/models/trace/insights/ModernHTTP.ts).
 */
const MIN_FILES_PER_ORIGIN = 6;

/** How many origins to name in the message */
const MAX_LISTED = 3;

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

function isHttp1(protocol: string | undefined): boolean {
  return protocol === 'http/1.1' || protocol === 'http/1.0';
}

/**
 * Judge the protocols the render's files arrived over.
 *
 * @param pageUrl - The audited page, to tell its own files from other sites'
 * @param assets - The ledger's rows
 * @param ledger - The ledger, for the document's own protocol
 */
function judgeProtocols(pageUrl: string, assets: AssetInfo[], ledger: ResourceLedger) {
  const ownStatic = assets.filter(
    (a) => STATIC_TYPES.has(a.resourceType) && a.protocol !== undefined && sameSite(a.url, pageUrl)
  );
  const protocols: Record<string, number> = {};
  for (const asset of ownStatic) protocols[asset.protocol!] = (protocols[asset.protocol!] ?? 0) + 1;

  const http1ByOrigin = new Map<string, number>();
  for (const asset of ownStatic) {
    if (!isHttp1(asset.protocol)) continue;
    const url = new URL(asset.url);
    if (LOCAL_HOSTS.has(url.hostname)) continue;
    http1ByOrigin.set(url.origin, (http1ByOrigin.get(url.origin) ?? 0) + 1);
  }
  const slow = [...http1ByOrigin.entries()]
    .filter(([, count]) => count >= MIN_FILES_PER_ORIGIN)
    .sort((a, b) => b[1] - a[1]);

  const documentProtocol = ledger.document?.protocol;
  const details: Record<string, unknown> = {
    ...(documentProtocol && { documentProtocol }),
    staticFilesByProtocol: protocols,
    threshold: { minFilesPerOrigin: MIN_FILES_PER_ORIGIN },
  };

  if (slow.length > 0) {
    const files = slow.reduce((sum, [, count]) => sum + count, 0);
    const listed = slow.slice(0, MAX_LISTED).map(([origin, count]) => `${origin} (${count})`);
    const more = slow.length > MAX_LISTED ? `, and ${slow.length - MAX_LISTED} more` : '';
    return warn(
      'perf-http2',
      `${files} of the site's own static files arrived over HTTP/1.1 from ${slow.length} origin(s) serving ${MIN_FILES_PER_ORIGIN} or more each: ${listed.join(', ')}${more}`,
      { ...details, http1Origins: Object.fromEntries(slow) }
    );
  }

  if (ownStatic.length === 0 && !documentProtocol) {
    return notMeasured('perf-http2', 'The render reported no protocol for the page or its own static files', details);
  }

  const modern = ownStatic.filter((a) => !isHttp1(a.protocol)).length;
  const older = ownStatic.length - modern;
  const page = documentProtocol ? `The page arrived over ${documentProtocol}` : 'The page';
  let message = `${page}, with no static files of its own`;
  if (ownStatic.length > 0 && older === 0) {
    message = `${page}, and all ${ownStatic.length} of its own static file(s) over HTTP/2 or HTTP/3`;
  } else if (ownStatic.length > 0) {
    // Say why HTTP/1.x files still pass, so the message does not read as a problem
    message =
      `${page}; ${modern} of its ${ownStatic.length} own static file(s) arrived over HTTP/2 or HTTP/3, ` +
      `and the ${older} over HTTP/1.x come from a local host or from origins serving fewer than ${MIN_FILES_PER_ORIGIN} each`;
  }
  return pass('perf-http2', message, details);
}

/**
 * Rule: Check for modern HTTP protocol support (HTTP/2, HTTP/3)
 *
 * HTTP/2 and HTTP/3 carry many requests over one connection, where HTTP/1.1
 * needs a connection per request in flight.
 *
 * Only a browser render reports the protocol each response used, so without
 * one this rule takes no reading: the run did not ask for it. With a render
 * whose engine reports network facts, it judges the protocol of the page's
 * own static files; a render that does not (the desktop app's) falls back to
 * the page's alt-svc header, which advertises HTTP/3.
 */
export const http2Rule = defineRule({
  id: 'perf-http2',
  name: 'HTTP/2+ Support',
  description: 'Checks that the site serves its own static files over HTTP/2 or HTTP/3',
  category: 'perf',
  weight: 5,
  renderOptional: true,
  run: (context: AuditContext) => {
    // The auditor answers for a page with no render without running this;
    // the same answer for a direct call
    if (context.renderedHtml === undefined) {
      return notMeasured('perf-http2', RENDER_NOT_REQUESTED, undefined, 'not-requested');
    }

    if (context.resourceLedger && context.assets) {
      return judgeProtocols(context.url, context.assets, context.resourceLedger);
    }

    const altSvc = context.headers['alt-svc'] || '';
    const details: Record<string, unknown> = {
      altSvc: altSvc || 'not set',
    };

    if (altSvc) {
      const supportsH3 = altSvc.includes('h3');
      if (supportsH3) {
        return pass(
          'perf-http2',
          'HTTP/3 support advertised via alt-svc header — optimal protocol performance',
          { ...details, protocol: 'h3' }
        );
      }
      return pass(
        'perf-http2',
        `alt-svc header present ("${altSvc.length > 80 ? altSvc.slice(0, 80) + '...' : altSvc}") — modern protocol support indicated`,
        details
      );
    }

    return warn(
      'perf-http2',
      'No alt-svc header found — server may not support HTTP/2 or HTTP/3 (informational)',
      details
    );
  },
});
