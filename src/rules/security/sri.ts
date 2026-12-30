import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';
import { agree } from '../count.js';

const SAMPLE_LIMIT = 8;

interface ExternalAsset {
  url: string;
  kind: 'script' | 'stylesheet';
}

/**
 * Jetpack's CDN: WordPress's own files and those of plugins, under the release
 * they shipped in (`/c/7.2/wp-includes/...`, `/p/woocommerce/11.3.2/...`). A
 * WordPress release can have two numbers.
 */
const JETPACK_CDN = 'c0.wp.com';
const JETPACK_RELEASE = /^\/(?:c|p\/[^/]+)\/\d+(?:\.\d+)+\//;

/**
 * Public CDNs that serve a library's files at a fixed URL per version. A file
 * there can carry an integrity hash, because its bytes never change once
 * published. Any other cross-origin file (a tag manager, analytics, a widget,
 * a site's own asset host) may change by design, and a hash on it would block
 * it at the next change.
 */
const PINNABLE_HOSTS = new Set([
  'cdnjs.cloudflare.com',
  'cdn.jsdelivr.net',
  'unpkg.com',
  'ajax.googleapis.com',
  'code.jquery.com',
  'stackpath.bootstrapcdn.com',
  'maxcdn.bootstrapcdn.com',
  'ajax.aspnetcdn.com',
  JETPACK_CDN,
]);

/** Three numeric parts, an optional `v`, an optional prerelease such as `-beta.1` */
const VERSION = String.raw`v?\d+\.\d+\.\d+(?:-[0-9A-Za-z][0-9A-Za-z.]*)?`;

/**
 * Where a URL can pin an exact version: after `@` (`x@1.2.3`, `x@v1.2.3`), as
 * a whole path segment (`/3.7.1/`), or in the file name (`jquery-3.7.1.min.js`).
 * A range or a tag (`@18`, `@^1`, `@latest`) resolves to whatever is newest
 * and so is not a pin.
 */
const PINNED = [
  new RegExp(`@${VERSION}(?=/|$)`),
  new RegExp(`/${VERSION}/`),
  new RegExp(`-${VERSION}(?:\\.min)?\\.(?:js|css)$`),
];

function decodePath(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * Files jsDelivr builds on request: a combined file (`/combine/`), an ES
 * module bundle (`/+esm`) and a package's default file (no file path, served
 * minified). Building the same source again need not give the same bytes, so
 * jsDelivr advises against an integrity hash on them
 * (https://www.jsdelivr.com/using-sri-with-dynamic-files).
 */
const JSDELIVR_GENERATED = [/^\/combine\//, /\/\+esm\/?$/, /^\/(?:npm\/(?:@[^/]+\/)?|gh\/[^/]+\/)[^/@]+@[^/]+\/?$/];

/** Whether a URL names a CDN file whose bytes are fixed, so a hash is possible */
export function isPinnedCdnFile(url: URL): boolean {
  const host = url.hostname.toLowerCase();
  if (!PINNABLE_HOSTS.has(host)) return false;
  const path = decodePath(url.pathname);
  if (host === 'cdn.jsdelivr.net' && JSDELIVR_GENERATED.some((pattern) => pattern.test(path))) return false;
  if (host === JETPACK_CDN) return JETPACK_RELEASE.test(path);
  return PINNED.some((pattern) => pattern.test(path));
}

function pageOrigin(pageUrl: string): string | null {
  try {
    return new URL(pageUrl).origin;
  } catch {
    return null;
  }
}

function absolute(raw: string, pageUrl: string): URL | null {
  try {
    return new URL(raw, pageUrl);
  } catch {
    return null;
  }
}

/**
 * Rule: Subresource Integrity
 *
 * A script or stylesheet loaded from a public CDN at an exact version can be
 * checked against a hash, so a compromised CDN cannot swap it (W3C
 * Subresource Integrity; MDN, "Subresource Integrity"). Only those files are
 * judged: a hash on a file whose content changes by design (a tag manager,
 * analytics, an unversioned URL) makes the browser refuse it at the next
 * change, so asking for one would break the page. Same-origin assets are
 * skipped.
 */
export const sriRule = defineRule({
  id: 'security-sri',
  name: 'Subresource Integrity',
  description: 'Checks that scripts and stylesheets loaded from a public CDN at an exact version set an integrity hash',
  category: 'security',
  weight: 3,
  run: (context: AuditContext) => {
    const origin = pageOrigin(finalUrlOf(context));
    if (!origin) {
      return pass('security-sri', 'Page URL has no origin to compare assets against', {
        assets: [],
      });
    }

    const missing: ExternalAsset[] = [];
    let missingCount = 0;
    let notJudged = 0;
    const { $ } = context;

    const consider = (raw: string | undefined, kind: ExternalAsset['kind'], integrity: string | undefined) => {
      if (!raw || integrity?.trim()) return;
      if (/^(?:data|javascript|blob):/i.test(raw.trim())) return;
      const url = absolute(raw, baseUrlOf(context));
      if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:')) return;
      if (url.origin === origin) return;
      if (!isPinnedCdnFile(url)) {
        notJudged++;
        return;
      }
      missingCount++;
      if (missing.length < SAMPLE_LIMIT) missing.push({ url: url.href, kind });
    };

    $('script[src]').each((_, el) => {
      const node = $(el);
      consider(node.attr('src'), 'script', node.attr('integrity'));
    });
    $('link[rel="stylesheet"][href]').each((_, el) => {
      const node = $(el);
      consider(node.attr('href'), 'stylesheet', node.attr('integrity'));
    });

    const notJudgedNote = notJudged > 0 && {
      notJudged,
      note: 'Cross-origin files that can change (tag managers, analytics, unversioned URLs) cannot carry a fixed hash and are not judged',
    };

    if (missingCount === 0) {
      return pass('security-sri', 'No script or stylesheet pinned to a CDN version is missing an integrity hash', {
        assets: [],
        ...notJudgedNote,
      });
    }

    return warn(
      'security-sri',
      `${missingCount} ${agree(missingCount, 'script or stylesheet', 'scripts or stylesheets')} loaded from a public CDN at an exact version ${agree(missingCount, 'has', 'have')} no integrity hash`,
      {
        assets: missing,
        ...notJudgedNote,
        recommendation:
          'Add an integrity attribute with the file’s sha384 hash, and crossorigin="anonymous", to these version-pinned CDN files.',
      }
    );
  },
});
