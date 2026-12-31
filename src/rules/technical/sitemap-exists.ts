import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail } from '../define-rule.js';
import { getText, urlServiceFor } from '../../net/url-service.js';
import { isBotProtection } from '../../pages/bot-protection.js';
import { rethrowIfAborted } from '../../shared/errors.js';
import { siteOriginOf } from '../../crawler/robots.js';
import { namedSitemaps, readSitemap } from '../sitemap-text.js';
import { noAnswer } from '../no-answer.js';
import { counted } from '../count.js';

/**
 * Rule: Check that a sitemap exists
 */
export const sitemapExistsRule = defineRule({
  id: 'technical-sitemap-exists',
  name: 'Sitemap Exists',
  description:
    'Checks that a sitemap.xml exists at /sitemap.xml or is referenced in robots.txt',
  category: 'technical',
  weight: 1,
  run: async (context: AuditContext) => {
    const baseUrl = siteOriginOf(context);
    const sitemapUrl = `${baseUrl}/sitemap.xml`;

    const checkedLocations: string[] = [];
    const foundSitemaps: string[] = [];
    /** Places that answer 200 with a web page */
    const htmlPages: string[] = [];
    /** The first place that gave no answer: a sitemap may be there */
    let silent: { url: string; why: unknown } | undefined;
    // What the run read as a sitemap is there, whatever a later request is told
    const read = new Set([context.sitemapContentUrl, ...(context.sitemapDocuments ?? []).map((document) => document.url)]);
    const isThere = async (url: string): Promise<boolean> => {
      if (read.has(url)) return true;
      try {
        const { status, failure } = await urlServiceFor(context).status(url);
        // A name that does not resolve or a closed port is an answer about the site
        if (status === 429 || (status === 0 && failure !== 'dns' && failure !== 'refused')) {
          silent ??= { url, why: status === 429 ? 'HTTP 429, too many requests' : (failure ?? 'network') };
        } else if (status >= 500) {
          // An error of the server says nothing about the file
          silent ??= { url, why: `HTTP ${status}` };
        } else if (status !== 200 && status !== 0 && status !== 404 && status !== 410 && isBotProtection(await getText(context, url))) {
          silent ??= { url, why: `HTTP ${status}, bot protection stopped this audit` };
        }
        if (status !== 200) return false;
      } catch (error) {
        rethrowIfAborted(error, context.signal);
        silent ??= { url, why: error };
        return false;
      }
      try {
        const reading = await readSitemap(context, url);
        if (reading.xml === null && reading.problem === 'html') {
          htmlPages.push(url);
          return false;
        }
      } catch (error) {
        // The server said it is there; technical-sitemap-valid reports what cannot be read
        rethrowIfAborted(error, context.signal);
      }
      return true;
    };

    // The sitemaps robots.txt names; /sitemap.xml only when none of them is
    // there, as technical-sitemap-valid reads them
    const check = async (url: string) => {
      checkedLocations.push(url);
      if (await isThere(url)) foundSitemaps.push(url);
    };
    const named = await namedSitemaps(context);
    for (const url of named.urls) await check(url);
    if (foundSitemaps.length === 0 && !checkedLocations.includes(sitemapUrl)) await check(sitemapUrl);
    silent ??= named.silent;

    if (foundSitemaps.length > 0) {
      return pass(
        'technical-sitemap-exists',
        `Sitemap found: ${counted(foundSitemaps.length, 'sitemap')} accessible`,
        {
          foundSitemaps,
          checkedLocations,
        }
      );
    }

    if (silent) return noAnswer('technical-sitemap-exists', silent.url, silent.why, { checkedLocations, foundSitemaps: [] });

    if (htmlPages.length > 0) {
      const [first] = htmlPages;
      return fail(
        'technical-sitemap-exists',
        `${first === sitemapUrl ? '/sitemap.xml' : `The sitemap robots.txt names, ${first},`} answers with an HTML page, not a sitemap`,
        { checkedLocations, foundSitemaps: [], htmlPages }
      );
    }

    if (named.urls.length === 0) {
      return fail(
        'technical-sitemap-exists',
        'No sitemap.xml found at default location and no sitemap referenced in robots.txt',
        {
          checkedLocations,
          foundSitemaps: [],
        }
      );
    }

    return warn(
      'technical-sitemap-exists',
      `Sitemap referenced in robots.txt but not accessible (checked ${counted(checkedLocations.length, 'location')})`,
      {
        checkedLocations,
        foundSitemaps: [],
      }
    );
  },
});
