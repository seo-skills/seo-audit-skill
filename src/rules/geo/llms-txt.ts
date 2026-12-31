import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';
import { siteOriginOf } from '../../crawler/robots.js';
import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';
import { brokeDown, looksLikeHtml, probeOnce } from './probe.js';
import { counted } from '../count.js';
import { noAnswer } from '../no-answer.js';
import { turnedAwayWords, turnsAuditAway } from '../turned-away.js';
import { linkHeaderLinks } from '../../pages/indexability.js';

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
 * and the page's own `Link` response header for rel="llms-txt", which a
 * documentation host sends with the file of its section (/docs/llms.txt).
 *
 * Without a reference it asks for /llms.txt, the path the convention names,
 * once per origin: a file that is there needs no link to be found. No other
 * address is tried, and the message names the one that was. A 429 or a 5xx
 * says that the server could not answer, not that there is no file.
 *
 * Note: This is informational. llms.txt is an emerging standard and is
 * not yet required for good GEO.
 *
 * Scoring:
 * - llms.txt referenced, or served at /llms.txt: pass
 * - Referenced on this site, and not there: warn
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
    /** Where the references lead */
    const targets: string[] = [];
    const refer = (href: string, as: string, base = baseUrlOf(context)): void => {
      references.push(as);
      try {
        targets.push(new URL(href, base).href);
      } catch {
        // An address that does not parse leads nowhere
      }
    };

    // Check for <link rel="llms" href="...">
    const llmsLink = $('link[rel="llms"]');
    if (llmsLink.length > 0) {
      const href = llmsLink.first().attr('href');
      if (href) {
        refer(href, `<link rel="llms" href="${href}">`);
      }
    }

    // Check for <meta name="llms" content="...">
    const llmsMeta = $('meta[name="llms" i]');
    if (llmsMeta.length > 0) {
      const content = llmsMeta.first().attr('content');
      if (content) {
        refer(content, `<meta name="llms" content="${content}">`);
      }
    }

    // Check for anchor links pointing to llms.txt paths
    const llmsPaths = ['/llms.txt', '/.well-known/llms.txt'];
    $('a[href]').each((_, el) => {
      const href = $(el).attr('href') || '';
      for (const path of llmsPaths) {
        if (href === path || href.endsWith(path)) {
          refer(href, `<a href="${href}"> link to ${path}`);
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
          refer(href, `<link rel="${rel}" href="${href}">`);
          return false;
        }
      }
    });

    const inHeader = linkHeaderLinks(context.headers['link']).filter(({ params }) => /(?:^|\s)llms(?:-full)?(?:-txt)?(?:\s|$)/i.test(params['rel'] ?? ''));
    // A header is not part of the document: <base> does not move its addresses
    for (const { target, params } of inHeader) refer(target, `Link: <${target}>; rel="${params['rel']}"`, finalUrlOf(context));

    const details: Record<string, unknown> = {
      references,
      referenceCount: references.length,
      note: 'llms.txt is an emerging standard (llmstxt.org) - not yet required but recommended for AI visibility',
    };

    const origin = siteOriginOf(context);
    if (references.length > 0) {
      // A link to a file that is not there helps nobody: an app answers any
      // address with its own HTML and a 200
      const target = targets.find((url) => origin !== null && url.startsWith(`${origin}/`));
      const answer = target ? await probeOnce(context, target, {}) : null;
      if (target && answer && (await turnsAuditAway(context, answer.status))) {
        return noAnswer('geo-llms-txt', target, turnedAwayWords(answer.status), details);
      }
      if (target && answer && brokeDown(answer.status)) return noAnswer('geo-llms-txt', target, `HTTP ${answer.status}`, details);
      if (target && answer && (answer.status >= 400 || (answer.status === 200 && looksLikeHtml(answer)))) {
        return warn(
          'geo-llms-txt',
          `The page references ${target}, which ${answer.status >= 400 ? `answers ${answer.status}` : 'answers with an HTML page instead of the file'}`,
          { ...details, recommendation: 'Publish the file at the address the page names, as text or Markdown, or remove the reference' }
        );
      }
      return pass(
        'geo-llms-txt',
        `llms.txt reference found (${counted(references.length, 'reference')})`,
        details
      );
    }

    const file = origin ? await probeOnce(context, `${origin}/llms.txt`, {}) : null;
    if (file?.status === 200 && !looksLikeHtml(file)) {
      return pass('geo-llms-txt', `The site publishes ${origin}/llms.txt`, details);
    }
    if (origin && !file) {
      return notMeasured('geo-llms-txt', `${origin}/llms.txt did not answer, and the page does not reference one`, details, 'could-not-verify');
    }

    if (file && (await turnsAuditAway(context, file.status))) {
      return noAnswer('geo-llms-txt', `${origin}/llms.txt`, turnedAwayWords(file.status), details);
    }
    if (file && brokeDown(file.status)) return noAnswer('geo-llms-txt', `${origin}/llms.txt`, `HTTP ${file.status}`, details);

    return warn(
      'geo-llms-txt',
      // Only what was asked: a file under another address is not known of
      file
        ? `No llms.txt at ${origin}/llms.txt (${file.status === 200 ? 'an HTML page answers' : `HTTP ${file.status}`}), and the page does not reference one - consider adding one for AI discoverability`
        : 'The page does not reference an llms.txt - consider adding one for AI discoverability',
      {
        ...details,
        recommendation:
          'Create /llms.txt describing your site for LLMs (see llmstxt.org)',
      }
    );
  },
});
