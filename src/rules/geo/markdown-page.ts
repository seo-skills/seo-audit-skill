import { repeatedRecords } from '../../site/redirect-aliases.js';
import { crawlOf } from '../../site/groups.js';
import type { AuditContext, RuleOptionValues, SiteContext } from '../../types.js';
import { defineRule, notMeasured, pass, readRuleOptions, warn } from '../define-rule.js';
import { leavesOpen, looksLikeHtml, probeOnce } from './probe.js';
import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';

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

/**
 * The page's own Markdown version as its `<link rel="alternate" type="text/markdown">`
 * names it: its path with `.md`, or an `index.md` under it. Such a link to
 * another file, a site's `/llms.txt` for one, is not a version of this page.
 */
function declaredMarkdown(context: AuditContext): string | null {
  const own = new URL(finalUrlOf(context));
  const path = own.pathname.replace(/\/$/, '').replace(/\.html?$/i, '');
  for (const el of context.$('link[rel~="alternate" i][type^="text/markdown" i][href]').toArray()) {
    const href = context.$(el).attr('href')!.trim();
    if (!URL.canParse(href, baseUrlOf(context))) continue;
    const target = new URL(href, baseUrlOf(context));
    if (target.host === own.host && [`${path}.md`, `${path}.html.md`, `${path}/index.md`].includes(target.pathname)) return target.href;
  }
  return null;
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
    // A linked file (a PDF, an image) is in the crawl's records, but no rule runs on it
    const keys = [...(site.pages ?? [])].flatMap(([key, page]) => (page.notHtml || isRoot(key) || repeated.has(key) ? [] : [key]));
    keys.sort((a, b) => (depth(a) === depth(b) ? 0 : depth(a) - depth(b)) || (a < b ? -1 : a > b ? 1 : 0));
    perSite.set(maxPages, (sample = new Set(keys.slice(0, maxPages))));
  }
  return sample;
}

/**
 * Rule: Markdown for this URL
 *
 * The origin root is covered by geo-markdown-response. Every other URL is
 * asked for `Accept: text/markdown` and for a sibling .md path, or the one the
 * page names. When the server turned a request away, the page's own word for
 * its version counts, and without one the answer is not known. No two pages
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

    const declared = declaredMarkdown(context);
    const sibling = declared ?? siblingMarkdown(finalUrlOf(context));
    let open = leavesOpen(negotiated);
    if (sibling) {
      const variant = await probeOnce(context, sibling, {});
      if (isMarkdown(variant)) {
        return pass('geo-markdown-page', `${sibling} is available`, { via: 'sibling' });
      }
      if (declared && leavesOpen(variant)) {
        return pass('geo-markdown-page', `The page names its Markdown version, ${declared}; the server did not answer the request for it`, { via: 'declared' });
      }
      open ||= leavesOpen(variant);
    }

    if (open) {
      return notMeasured(
        'geo-markdown-page',
        'The site did not answer the requests for a Markdown version of this URL, or refused them, so whether it has one is not known',
        undefined,
        'could-not-verify'
      );
    }

    return warn('geo-markdown-page', 'This URL has no Markdown representation', {
      recommendation:
        'Answer Accept: text/markdown for this URL, or publish the same path with a .md suffix.',
    });
  },
});
