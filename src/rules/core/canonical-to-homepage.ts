import type { AuditContext } from '../../types.js';
import { isUnrenderedScriptShell } from '../../pages/script-shell.js';
import { defineRule, pass, fail } from '../define-rule.js';
import { pathText } from '../url-text.js';
import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';

/**
 * Resolve a potentially relative canonical href to an absolute URL.
 */
function resolveCanonical(href: string, pageUrl: string): URL | null {
  try {
    return new URL(href, pageUrl);
  } catch {
    return null;
  }
}

/** `/`, and the names a server also gives its front page: `/index`, `/index.php`, `/Default.aspx` */
const isHomePath = (path: string): boolean => /^\/(?:(?:index|default)(?:\.\w+)?\/?)?$/i.test(path);

const bareHost = (url: URL): string => url.hostname.replace(/^www\./, '');

/** Whether the canonical is the front page of the site this page is on. A subdomain's site is also the one it is under */
function namesHomepage(canonical: URL, page: URL): boolean {
  if (!isHomePath(canonical.pathname) || canonical.search !== '') return false;
  const home = bareHost(canonical);
  return bareHost(page) === home || bareHost(page).endsWith(`.${home}`);
}

/**
 * Whether the crawl read the same text here and on the homepage, as on
 * `/homepage` beside `/`. An empty shell a script fills has the same text on
 * every page, which says nothing. Asked last: only a page about to be failed
 * waits for the crawl to end.
 */
function isCopyOfHomepage(context: AuditContext, canonical: URL): boolean {
  const { site } = context;
  if (!site?.pages || isUnrenderedScriptShell(context)) return false;
  const own = site.pages.get(site.normalize(context.url))?.contentHash;
  return own !== undefined && own === site.pages.get(site.normalize(canonical.href))?.contentHash;
}

/**
 * Rule: Canonical Pointing to Homepage
 *
 * Detects a common misconfiguration where non-homepage pages have their
 * canonical URL set to the site's homepage ("/"). This tells search engines
 * to treat every page as a duplicate of the homepage, which can cause
 * severe loss of organic traffic to inner pages.
 */
export const canonicalToHomepageRule = defineRule({
  id: 'core-canonical-to-homepage',
  name: 'Canonical Pointing to Homepage',
  description: 'Checks if a non-homepage has its canonical URL pointing to the homepage',
  category: 'core',
  weight: 6,
  run: async (context: AuditContext) => {
    const { $ } = context;
    // Resolve against the document's base; compare with the URL that served
    // the page, which is what a self-reference names after a redirect
    const url = finalUrlOf(context);
    const base = baseUrlOf(context);

    const canonicalHref = $('link[rel="canonical"]').first().attr('href')?.trim();

    // No canonical tag - nothing to check (handled by canonical-present rule)
    if (!canonicalHref) {
      return pass(
        'core-canonical-to-homepage',
        'No canonical tag present; skipping homepage check',
        { canonicalFound: false }
      );
    }

    // Parse the page URL
    let pageUrl: URL;
    try {
      pageUrl = new URL(url);
    } catch {
      return pass(
        'core-canonical-to-homepage',
        'Could not parse page URL; skipping check',
        { url }
      );
    }

    // If the current page IS the homepage, canonicalizing to "/" is correct
    const pagePath = pageUrl.pathname.replace(/\/$/, '') || '/';
    if (isHomePath(pagePath)) {
      return pass(
        'core-canonical-to-homepage',
        'Page is the homepage; canonical to homepage is expected',
        { pageUrl: url, pagePath }
      );
    }

    // Resolve canonical to absolute URL
    const canonicalUrl = resolveCanonical(canonicalHref, base);
    if (!canonicalUrl) {
      return pass(
        'core-canonical-to-homepage',
        'Canonical URL could not be resolved; skipping homepage check',
        { canonicalHref }
      );
    }

    const canonicalPath = canonicalUrl.pathname.replace(/\/$/, '') || '/';

    if (namesHomepage(canonicalUrl, pageUrl)) {
      if (isCopyOfHomepage(context, canonicalUrl)) {
        return pass('core-canonical-to-homepage', 'Page has the text of the homepage; canonical to homepage is expected', {
          canonicalUrl: canonicalUrl.href,
          pagePath: pageUrl.pathname,
          copyOfHomepage: true,
        });
      }
      return fail(
        'core-canonical-to-homepage',
        `Non-homepage page canonicalizes to homepage: canonical is "${canonicalHref}" but page path is "${pathText(pageUrl)}"`,
        {
          canonicalUrl: canonicalUrl.href,
          canonicalPath,
          pageUrl: url,
          pagePath: pageUrl.pathname,
          recommendation: 'Set the canonical URL to the current page URL (self-referencing canonical) unless this is an intentional redirect',
        }
      );
    }

    return pass(
      'core-canonical-to-homepage',
      'Canonical URL does not point to the homepage',
      {
        canonicalUrl: canonicalUrl.href,
        canonicalPath,
        pagePath: pageUrl.pathname,
      }
    );
  },
});
