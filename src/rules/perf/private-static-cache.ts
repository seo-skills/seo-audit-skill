import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, notMeasured, notRecorded } from '../define-rule.js';
import { isOwnPrivateStaticFile, isSuccess, sameSite, STATIC_TYPES, tagServerOrigins } from '../../site/resources.js';
import { agree } from '../count.js';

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
 *
 * Only the site's own files are judged: another site's pixel or embed is
 * often private on purpose, and its headers are not the site's to change.
 * A Google tag served from the site's own tag server, or through a path of the
 * site (`/metrics/?id=GTM-…`), is written for each request and is no static
 * file either.
 * A file also sent `no-store` is left out: then no cache may keep it at
 * all, a deliberate choice that perf-asset-cache-policy does not judge
 * either.
 */
export const privateStaticCacheRule = defineRule({
  id: 'perf-private-static-cache',
  name: 'Shared Caching of Static Files',
  description: "Warns when the site's own stylesheets, scripts, images or fonts are sent with Cache-Control: private",
  category: 'perf',
  weight: 3,
  advisory: true,
  requiresRender: true,
  run: (context: AuditContext) => {
    const { assets } = context;
    if (!assets) {
      return notMeasured(
        'perf-private-static-cache',
        notRecorded('the files the page loads'),
        undefined,
        'unsupported'
      );
    }

    const staticFiles = assets.filter(
      (a) => STATIC_TYPES.has(a.resourceType) && isSuccess(a) && sameSite(a.url, context.url)
    );
    const tagServers = tagServerOrigins(assets, (context.rendered$ ?? context.$)('script#gtm-loader[src]').attr('src'), context.url);
    const privateFiles = staticFiles.filter((a) => isOwnPrivateStaticFile(context.url, a, tagServers));
    const details: Record<string, unknown> = {
      staticFiles: staticFiles.length,
      privateFiles: privateFiles.length,
    };

    if (privateFiles.length === 0) {
      return pass(
        'perf-private-static-cache',
        staticFiles.length > 0
          ? `${staticFiles.length === 1 ? "The site's 1 static file is not" : `None of the site's ${staticFiles.length} static files is`} marked Cache-Control: private`
          : 'The render loaded no static files from the site',
        details
      );
    }

    const listed = privateFiles.slice(0, MAX_LISTED).map((a) => a.url);
    const more = privateFiles.length > MAX_LISTED ? `, and ${privateFiles.length - MAX_LISTED} more` : '';
    return warn(
      'perf-private-static-cache',
      `${privateFiles.length} of the site's static files ${agree(privateFiles.length, 'is', 'are')} sent with Cache-Control: private, so no CDN or proxy may keep a copy: ${listed.join(', ')}${more}`,
      { ...details, files: privateFiles.map((a) => a.url) }
    );
  },
});
