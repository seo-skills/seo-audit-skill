import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { findItemsByType, hasField } from './utils.js';
import { finalUrlOf } from '../../crawler/url-filter.js';

/**
 * Rule: WebSite Schema
 *
 * Checks that the homepage carries WebSite markup with a name and a URL,
 * where Google reads the site name shown in results (Google Search Central,
 * "Provide a site name to Google Search"). It once asked for a SearchAction
 * too; Google retired the sitelinks search box that used it in November 2024.
 */
export const structuredDataWebsiteSearchRule = defineRule({
  id: 'schema-website-search',
  name: 'WebSite Schema',
  description: 'Checks that the homepage has WebSite schema with the name and URL Google uses for the site name',
  category: 'schema',
  weight: 8,
  run: (context: AuditContext) => {
    const { $ } = context;

    // Check if this is the homepage: the URL that served the page
    const isHomepage = new URL(finalUrlOf(context)).pathname === '/';

    const websites = findItemsByType($, 'WebSite');

    if (!isHomepage) {
      // Elsewhere a WebSite is usually a reference ("isPartOf"), which needs no name
      return pass('schema-website-search', 'Not the homepage, where Google reads the site name', { isHomepage: false });
    }

    if (websites.length === 0) {
      return warn('schema-website-search', 'Homepage missing WebSite schema', {
        isHomepage: true,
        suggestion: 'Add WebSite schema with name and url, which Google reads for the site name in results',
      });
    }

    // Google shows the site's name from WebSite markup on the homepage, and
    // needs its name and url for that
    const issues: string[] = [];
    for (const site of websites) {
      if (!hasField(site, 'name')) issues.push('WebSite missing name');
      if (!hasField(site, 'url')) issues.push('WebSite missing url');
    }

    if (issues.length > 0) {
      return warn('schema-website-search', issues.join('; '), { websiteCount: websites.length, issues });
    }

    return pass('schema-website-search', 'WebSite schema gives the site name and URL', {
      websiteCount: websites.length,
    });
  },
});
