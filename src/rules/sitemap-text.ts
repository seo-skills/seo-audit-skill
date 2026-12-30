import type { AuditContext, RuleResult, UrlFailure } from '../types.js';
import { notMeasured } from './define-rule.js';
import { MAX_SITEMAP_BYTES } from '../net/fetch.js';
import { urlServiceFor } from '../net/url-service.js';
import { readRobotsTxt, robotsTxtUrlOf } from '../crawler/robots.js';
import { unansweredSitemaps, unpackSitemap } from '../crawler/sitemap.js';
import { rethrowIfAborted } from '../shared/errors.js';
import { isHtmlDocument } from '../shared/html-document.js';

/** A sitemap's XML; or why there is none to read */
export type SitemapReading =
  | { xml: string }
  /** `absent`: any answer but 200. `no-answer`: none, or one that broke off. `html`: a web page, not a sitemap. `broken-gzip`: a gzip file that does not unpack */
  | { xml: null; problem: 'absent' | 'html' | 'broken-gzip' }
  | { xml: null; problem: 'no-answer'; failure?: UrlFailure };

/** Every page of a run asks for the same document */
const unpacked = new WeakMap<Uint8Array, { xml: string | null }>();

/**
 * One sitemap document as text, unpacked when it is a gzip file
 * (`sitemap.xml.gz`), for the rules that read a sitemap themselves.
 *
 * The document the audit already read is used as it is. Another one is asked
 * for once per run, and unpacked by the same code.
 */
export async function readSitemap(
  context: Pick<AuditContext, 'url' | 'urls' | 'signal' | 'sitemapContent' | 'sitemapContentUrl'>,
  url: string
): Promise<SitemapReading> {
  if (context.sitemapContent !== undefined && context.sitemapContentUrl === url) return { xml: context.sitemapContent };
  const info = await urlServiceFor(context).get(url, {
    method: 'GET',
    needBytes: 'all',
    timeoutMs: 30_000,
    maxBytes: MAX_SITEMAP_BYTES,
  });
  if (info.status === 0) return { xml: null, problem: 'no-answer', ...(info.failure && { failure: info.failure }) };
  if (info.status !== 200) return { xml: null, problem: 'absent' };
  const bytes = info.bytes ?? new Uint8Array(0);
  let reading = unpacked.get(bytes);
  if (!reading) unpacked.set(bytes, (reading = { xml: unpackSitemap(bytes) }));
  if (reading.xml === null) return { xml: null, problem: 'broken-gzip' };
  return isHtmlDocument(reading.xml) ? { xml: null, problem: 'html' } : { xml: reading.xml };
}

/**
 * The URLs of a plain text sitemap: one absolute address on every line, and
 * nothing else (sitemaps.org, "Text file"). Null for any other text.
 */
export function textSitemapUrls(text: string): string[] | null {
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/).map((line) => line.trim()).filter(Boolean);
  return lines.length > 0 && lines.every((line) => /^https?:\/\/\S+$/i.test(line) && URL.canParse(line)) ? lines : null;
}

/**
 * The result of a rule that has no sitemap URL to check because the sitemap
 * did not answer the run: that is not the same as a site without one. Null
 * when the sitemap answered, or there is none.
 */
export function sitemapUnread(ruleId: string, context: Pick<AuditContext, 'sitemapGaps'>): RuleResult | null {
  const [first] = unansweredSitemaps(context.sitemapGaps);
  if (!first) return null;
  const why = first.problem === 'no answer' ? 'did not answer' : `answered ${first.problem}`;
  return notMeasured(ruleId, `Not checked: the sitemap ${first.url} ${why}`, { sitemapUrl: first.url, problem: first.problem }, 'could-not-verify');
}

/** The sitemaps robots.txt names; `silent` when robots.txt gave no answer that says */
export interface NamedSitemaps {
  urls: string[];
  silent?: { url: string; why: unknown };
}

/**
 * Every sitemap robots.txt names, in its order, each once. A site's sitemap is
 * the one named there: `/sitemap.xml` is only a guess for a site that names
 * none, and may be an ordinary page of it. A path alone is read against
 * robots.txt's own address.
 */
export async function namedSitemaps(context: AuditContext): Promise<NamedSitemaps> {
  const robotsTxtUrl = robotsTxtUrlOf(context);
  let robots: { statusCode: number; html: string };
  try {
    robots = await readRobotsTxt(context);
  } catch (error) {
    rethrowIfAborted(error, context.signal);
    return { urls: [], silent: { url: robotsTxtUrl, why: error } };
  }
  const { statusCode } = robots;
  if (statusCode === 429 || statusCode >= 500) return { urls: [], silent: { url: robotsTxtUrl, why: `HTTP ${statusCode}` } };
  if (statusCode !== 200) return { urls: [] };
  const urls = new Set<string>();
  for (const [, named] of robots.html.matchAll(/^[^\S\n]*sitemap:[^\S\n]*([^\s#]\S*)/gim)) {
    if (URL.canParse(named)) urls.add(named);
    else if (URL.canParse(named, robotsTxtUrl)) urls.add(new URL(named, robotsTxtUrl).href);
  }
  return { urls: [...urls] };
}
