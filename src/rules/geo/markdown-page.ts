import { repeatedRecords } from '../../site/redirect-aliases.js';
import { crawlOf } from '../../site/groups.js';
import type { AuditContext, RuleOptionValues, SiteContext } from '../../types.js';
import { defineRule, notMeasured, pass, readRuleOptions, warn } from '../define-rule.js';
import { looksLikeHtml, probeOnce } from './probe.js';
import { finalUrlOf } from '../../crawler/url-filter.js';

function isMarkdown(result: { status: number; contentType: string; body: string } | null): boolean {
  if (!result || result.status !== 200) return false;
  if (/markdown/i.test(result.contentType)) return true;
  return !looksLikeHtml(result);
}

function siblingMarkdown(pageUrl: string): string | null {
  try {
    const url = new URL(pageUrl);
    if (url.pathname === '/' || url.pathname === '') return null;
    const path = url.pathname.replace(/\/$/, '');
    return `${url.origin}${path}.md`;
  } catch {
    return null;
  }
}

function isRoot(url: string): boolean {
  const { pathname } = new URL(url);
  return pathname === '/' || pathname === '';
}

/** Per crawl: the page keys one `max_pages` asks about */
const samples = new WeakMap<object, Map<number, Set<string>>>();

/**
 * The pages of a crawl this check asks: at most `maxPages`, fewest clicks
 * from the start page first, then by URL, so the same crawl asks the same
 * pages whatever order they were fetched or scored in.
 */
function sampleOf(site: SiteContext, maxPages: number): Set<string> {
  let perSite = samples.get(crawlOf(site));
  if (!perSite) samples.set(crawlOf(site), (perSite = new Map()));
  let sample = perSite.get(maxPages);
  if (!sample) {
    const repeated = repeatedRecords(site);
    const depth = (key: string) => site.depthByUrl.get(key) ?? Infinity;
    const keys = [...(site.pages?.keys() ?? [])].filter((key) => !isRoot(key) && !repeated.has(key));
    keys.sort((a, b) => (depth(a) === depth(b) ? 0 : depth(a) - depth(b)) || (a < b ? -1 : a > b ? 1 : 0));
    perSite.set(maxPages, (sample = new Set(keys.slice(0, maxPages))));
  }
  return sample;
}

/**
 * Rule: Markdown for this URL
 *
 * The origin root is covered by geo-markdown-response. Every other URL is
 * asked for `Accept: text/markdown` and for a sibling .md path. No two pages
 * share that answer, so a crawl asks `max_pages` of them and reports the rest
 * as not measured: two requests for every page of a large site cost it more
 * than the answer is worth.
 */
export const markdownPageRule = defineRule({
  id: 'geo-markdown-page',
  name: 'Markdown For This URL',
  description: 'Checks that a non-root URL has a Markdown representation',
  category: 'geo',
  weight: 1,
  options: {
    max_pages: {
      type: 'number',
      default: 50,
      min: 1,
      max: 100000,
      description: 'Most pages one crawl asks for Markdown, two requests each; the rest are reported as not measured',
    },
  },
  run: async (context: AuditContext, options?: RuleOptionValues) => {
    let path = '/';
    try {
      path = new URL(finalUrlOf(context)).pathname;
    } catch {
      return pass('geo-markdown-page', 'Page URL cannot be parsed', { found: false });
    }
    if (path === '/' || path === '') {
      return pass('geo-markdown-page', 'The origin root is checked by the Markdown response rule', {
        root: true,
      });
    }

    const maxPages = readRuleOptions(markdownPageRule, options).max_pages as number;
    const { site } = context;
    if (site?.pages && site.pages.size > maxPages) {
      const sample = sampleOf(site, maxPages);
      if (sample.size >= maxPages && !sample.has(site.normalize(context.url))) {
        return notMeasured(
          'geo-markdown-page',
          `Not asked: this crawl asks its ${maxPages} pages nearest the start page for Markdown. Raise this rule's max_pages option in seomator.toml to ask more`,
          { maxPages },
          'could-not-verify'
        );
      }
    }

    const negotiated = await probeOnce(context, finalUrlOf(context), { Accept: 'text/markdown' });
    if (isMarkdown(negotiated)) {
      return pass('geo-markdown-page', 'This URL responds with Markdown', { via: 'accept' });
    }

    const sibling = siblingMarkdown(finalUrlOf(context));
    if (sibling) {
      const variant = await probeOnce(context, sibling, {});
      if (isMarkdown(variant)) {
        return pass('geo-markdown-page', `${sibling} is available`, { via: 'sibling' });
      }
    }

    return warn('geo-markdown-page', 'This URL has no Markdown representation', {
      recommendation:
        'Answer Accept: text/markdown for this URL, or publish the same path with a .md suffix.',
    });
  },
});
