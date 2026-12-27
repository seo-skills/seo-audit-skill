import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';
import { siteOriginOf } from '../../crawler/robots.js';
import { looksLikeHtml, probeOnce } from './probe.js';
import { counted } from '../count.js';

/**
 * Rule: llms.txt Reference
 *
 * Checks whether the page references an llms.txt file. The llms.txt
 * standard (llmstxt.org) is an emerging convention that provides
 * machine-readable context about a site specifically for large language
 * models - describing what the site does, how to cite it, and which
 * pages are most useful for AI consumption.
 *
 * This rule inspects the page HTML for:
 * - <link rel="llms" href="..."> tag
 * - <meta name="llms" content="..."> tag
 * - Any anchor link pointing to /llms.txt or /.well-known/llms.txt
 *
 * Without a reference it asks for /llms.txt, the path the convention names,
 * once per origin: a file that is there needs no link to be found.
 *
 * Note: This is informational. llms.txt is an emerging standard and is
 * not yet required for good GEO.
 *
 * Scoring:
 * - llms.txt referenced, or served at /llms.txt: pass
 * - Neither: warn (informational)
 */
export const llmsTxtRule = defineRule({
  id: 'geo-llms-txt',
  name: 'llms.txt Reference',
  description:
    'Checks if the page references an llms.txt file for AI discoverability (emerging standard)',
  category: 'geo',
  weight: 15,
  run: async (context: AuditContext) => {
    const { $ } = context;

    const references: string[] = [];

    // Check for <link rel="llms" href="...">
    const llmsLink = $('link[rel="llms"]');
    if (llmsLink.length > 0) {
      const href = llmsLink.first().attr('href');
      if (href) {
        references.push(`<link rel="llms" href="${href}">`);
      }
    }

    // Check for <meta name="llms" content="...">
    const llmsMeta = $('meta[name="llms" i]');
    if (llmsMeta.length > 0) {
      const content = llmsMeta.first().attr('content');
      if (content) {
        references.push(`<meta name="llms" content="${content}">`);
      }
    }

    // Check for anchor links pointing to llms.txt paths
    const llmsPaths = ['/llms.txt', '/.well-known/llms.txt'];
    $('a[href]').each((_, el) => {
      const href = $(el).attr('href') || '';
      for (const path of llmsPaths) {
        if (href === path || href.endsWith(path)) {
          references.push(`<a href="${href}"> link to ${path}`);
          return false; // break each loop for this element
        }
      }
    });

    // Also check <link> tags with href containing llms.txt
    $('link[href]').each((_, el) => {
      const href = $(el).attr('href') || '';
      const rel = $(el).attr('rel') || '';
      // Skip the rel="llms" we already checked
      if (rel === 'llms') return;
      for (const path of llmsPaths) {
        if (href === path || href.endsWith(path)) {
          references.push(`<link rel="${rel}" href="${href}">`);
          return false;
        }
      }
    });

    const details: Record<string, unknown> = {
      references,
      referenceCount: references.length,
      note: 'llms.txt is an emerging standard (llmstxt.org) - not yet required but recommended for AI visibility',
    };

    if (references.length > 0) {
      return pass(
        'geo-llms-txt',
        `llms.txt reference found (${counted(references.length, 'reference')})`,
        details
      );
    }

    const origin = siteOriginOf(context);
    const file = origin ? await probeOnce(context, `${origin}/llms.txt`, {}) : null;
    if (file?.status === 200 && !looksLikeHtml(file)) {
      return pass('geo-llms-txt', `The site publishes ${origin}/llms.txt`, details);
    }
    if (origin && !file) {
      return notMeasured('geo-llms-txt', `${origin}/llms.txt did not answer, and the page does not reference one`, details, 'could-not-verify');
    }

    return warn(
      'geo-llms-txt',
      'No llms.txt on the site or referenced by the page - consider adding one for AI discoverability',
      {
        ...details,
        recommendation:
          'Add <link rel="llms" href="/llms.txt"> in <head>, or create /llms.txt describing your site for LLMs (see llmstxt.org)',
      }
    );
  },
});
