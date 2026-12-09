import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';
import { isPrivateCache, STATIC_TYPES } from '../../site/resources.js';

/** How many files to name */
const MAX_LISTED = 5;

/**
 * Rule: Static files kept out of shared caches (advisory)
 *
 * `Cache-Control: private` lets only the visitor's own browser store a
 * response; a CDN or proxy must not (RFC 9111 §5.2.2.7,
 * https://www.rfc-editor.org/rfc/rfc9111#section-5.2.2.7). That suits a
 * personalised page, but a stylesheet, script, image or font is the same for
 * everyone, and marking it private sends every first visit back to the
 * origin server.
 */
export const privateStaticCacheRule = defineRule({
  id: 'perf-private-static-cache',
  name: 'Shared Caching of Static Files',
  description: 'Warns when stylesheets, scripts, images or fonts are sent with Cache-Control: private',
  category: 'perf',
  weight: 3,
  advisory: true,
  requiresRender: true,
  run: (context: AuditContext) => {
    const { assets } = context;
    if (!assets) {
      return notMeasured(
        'perf-private-static-cache',
        'This renderer does not report the files a page loads (the desktop app cannot yet)',
        undefined,
        'unsupported'
      );
    }

    const staticFiles = assets.filter(
      (a) => STATIC_TYPES.has(a.resourceType) && a.statusCode >= 200 && a.statusCode < 300
    );
    const privateFiles = staticFiles.filter(isPrivateCache);
    const details: Record<string, unknown> = {
      staticFiles: staticFiles.length,
      privateFiles: privateFiles.length,
    };

    if (privateFiles.length === 0) {
      return pass(
        'perf-private-static-cache',
        staticFiles.length > 0
          ? `None of the ${staticFiles.length} static file(s) is marked Cache-Control: private`
          : 'The render loaded no static files',
        details
      );
    }

    const listed = privateFiles.slice(0, MAX_LISTED).map((a) => a.url);
    const more = privateFiles.length > MAX_LISTED ? `, and ${privateFiles.length - MAX_LISTED} more` : '';
    return warn(
      'perf-private-static-cache',
      `${privateFiles.length} static file(s) are sent with Cache-Control: private, so no CDN or proxy may keep a copy: ${listed.join(', ')}${more}`,
      { ...details, files: privateFiles.map((a) => a.url) }
    );
  },
});
