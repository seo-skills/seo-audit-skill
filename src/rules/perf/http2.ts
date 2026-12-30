import type { AssetInfo, AuditContext, ResourceLedger } from '../../types.js';
import { defineRule, pass, warn, notMeasured, RENDER_NOT_REQUESTED } from '../define-rule.js';
import { isHttp1, MIN_HTTP1_FILES_PER_ORIGIN as MIN_FILES_PER_ORIGIN, ownStaticFiles, slowHttp1Origins } from '../../site/resources.js';
import { agree, counted } from '../count.js';

/** How many origins to name in the message */
const MAX_LISTED = 3;

/**
 * Judge the protocols the render's files arrived over.
 *
 * @param pageUrl - The audited page, to tell its own files from other sites'
 * @param assets - The ledger's rows
 * @param ledger - The ledger, for the document's own protocol
 */
function judgeProtocols(pageUrl: string, assets: AssetInfo[], ledger: ResourceLedger) {
  // The threshold, and leaving out localhost and other sites' files, are
  // explained with `MIN_HTTP1_FILES_PER_ORIGIN` in site/resources.ts
  const ownStatic = ownStaticFiles(pageUrl, assets);
  const protocols: Record<string, number> = {};
  for (const asset of ownStatic) protocols[asset.protocol!] = (protocols[asset.protocol!] ?? 0) + 1;

  const slow = [...slowHttp1Origins(pageUrl, assets).entries()].sort((a, b) => b[1] - a[1]);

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
      `${files} of the site's own static files arrived over HTTP/1.1 from ${counted(slow.length, 'origin')} serving ${MIN_FILES_PER_ORIGIN} or more each: ${listed.join(', ')}${more}`,
      { ...details, http1Origins: Object.fromEntries(slow) }
    );
  }

  if (ownStatic.length === 0 && !documentProtocol) {
    return notMeasured('perf-http2', 'The render reported no protocol for the page or its own static files', details, 'could-not-verify');
  }

  const modern = ownStatic.filter((a) => !isHttp1(a.protocol)).length;
  const older = ownStatic.length - modern;
  const page = documentProtocol ? `The page arrived over ${documentProtocol}` : 'The page';
  let message = `${page}, with no static files of its own`;
  if (ownStatic.length > 0 && older === 0) {
    message = `${page}, and ${ownStatic.length === 1 ? 'its 1 own static file' : `all ${ownStatic.length} of its own static files`} over HTTP/2 or HTTP/3`;
  } else if (ownStatic.length > 0) {
    // Say why HTTP/1.x files still pass, so the message does not read as a problem
    message =
      `${page}; ${modern} of its ${counted(ownStatic.length, 'own static file')} arrived over HTTP/2 or HTTP/3, ` +
      `and the ${older} over HTTP/1.x ${agree(older, 'comes', 'come')} from a local host or from origins serving fewer than ${MIN_FILES_PER_ORIGIN} each`;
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
