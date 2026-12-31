import { oncePerList } from '../../site/groups.js';
import type { AuditContext, RuleResult } from '../../types.js';
import { defineRule, notMeasured, pass, warn, fail } from '../define-rule.js';
import { parseTextSitemap } from '../../crawler/sitemap.js';
import { namedSitemaps, readSitemap, type SitemapReading } from '../sitemap-text.js';
import { robotsTxtUrlOf, siteOriginOf } from '../../crawler/robots.js';
import { noAnswer } from '../no-answer.js';
import { urlServiceFor } from '../../net/url-service.js';
import { rethrowIfAborted } from '../../shared/errors.js';
import { counted } from '../count.js';
import { brokenSitemapsMessage, CUT_OFF, DAMAGED_GZIP, isCutOff, NESTED_INDEX, NO_SITEMAP, WEB_PAGE, type BrokenSitemap } from '../../shared/sitemap-faults.js';

/** How much of a stray `&` a finding quotes */
const QUOTED = 60;

/** What an entry tag of a sitemap lacks, and characters XML does not allow, outside comments and CDATA */
function xmlMistakes(content: string, entry: 'url' | 'sitemap'): string[] {
  const issues: string[] = [];
  const text = content.replace(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>/g, (part) => (part.startsWith('<!--') ? '' : 'cdata'));

  const strayAmpersands = [...text.matchAll(/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);)/gi)];
  if (strayAmpersands.length > 0) {
    const at = strayAmpersands[0].index;
    const line = text.slice(text.lastIndexOf('>', at) + 1, at + QUOTED).split(/[<\n]/)[0].trim();
    issues.push(`${counted(strayAmpersands.length, '"&" is', '"&" are')} not escaped as &amp;, so the file is not valid XML: ${line}`);
  }

  // `<url/>` is an entry that opens and closes, with nothing in it
  const opened = text.match(new RegExp(`<${entry}(?:\\s[^>]*)?>`, 'gi'))?.filter((tag) => !tag.endsWith('/>')).length ?? 0;
  const closed = text.match(new RegExp(`</${entry}\\s*>`, 'gi'))?.length ?? 0;
  if (opened !== closed) {
    issues.push(`${opened} <${entry}> tags are opened and ${closed} closed`);
    return issues;
  }
  const entries = text.match(new RegExp(`<${entry}(?:\\s[^>]*)?/>|<${entry}(?:\\s[^>]*)?>[\\s\\S]*?</${entry}\\s*>`, 'gi')) ?? [];
  const withoutLoc = entries.filter((one) => !/<loc[\s>]/i.test(one)).length;
  // One without any <loc> is reported as such
  if (withoutLoc > 0 && withoutLoc < entries.length) issues.push(`${counted(withoutLoc, `<${entry}> entry has`, `<${entry}> entries have`)} no <loc>`);
  return issues;
}

/**
 * Validates sitemap XML structure
 */
function validateSitemapXml(content: string): {
  isValid: boolean;
  isSitemapIndex: boolean;
  urlCount: number;
  issues: string[];
} {
  const issues: string[] = [];
  let isSitemapIndex = false;
  let urlCount = 0;

  // Check for XML declaration or root elements
  const trimmedContent = content.trim();

  // Check if it looks like XML
  if (!trimmedContent.startsWith('<?xml') && !trimmedContent.startsWith('<')) {
    issues.push('Content does not appear to be valid XML');
    return { isValid: false, isSitemapIndex: false, urlCount: 0, issues };
  }

  // Check for sitemap namespace or root element
  const hasUrlsetTag = /<urlset[\s>]/i.test(content);
  const hasSitemapindexTag = /<sitemapindex[\s>]/i.test(content);

  if (!hasUrlsetTag && !hasSitemapindexTag) {
    issues.push('Missing <urlset> or <sitemapindex> root element');
    return { isValid: false, isSitemapIndex: false, urlCount: 0, issues };
  }

  isSitemapIndex = hasSitemapindexTag;

  // Count URLs
  if (isSitemapIndex) {
    // Count <sitemap> entries in sitemap index
    const sitemapMatches = content.match(/<sitemap[\s>]/gi);
    urlCount = sitemapMatches ? sitemapMatches.length : 0;

    // Check for <loc> tags
    const locMatches = content.match(/<loc>/gi);
    if (!locMatches || locMatches.length === 0) {
      issues.push('Sitemap index contains no <loc> tags');
    }
  } else {
    // Count <url> entries in regular sitemap
    const urlMatches = content.match(/<url[\s>]/gi);
    urlCount = urlMatches ? urlMatches.length : 0;

    // Check for <loc> tags
    const locMatches = content.match(/<loc>/gi);
    if (!locMatches || locMatches.length === 0) {
      issues.push('Sitemap contains no <loc> tags');
    }

    // Warn if sitemap has no URLs
    if (urlCount === 0) {
      issues.push('Sitemap contains no <url> entries');
    }
  }

  // Check for proper closing tags
  if (!isSitemapIndex && isCutOff(content)) {
    issues.push('Missing closing </urlset> tag');
  }

  if (isSitemapIndex && isCutOff(content)) {
    issues.push('Missing closing </sitemapindex> tag');
  }

  issues.push(...xmlMistakes(content, isSitemapIndex ? 'sitemap' : 'url'));

  // Check for sitemap namespace (recommended)
  const hasSitemapNamespace =
    /xmlns\s*=\s*["']http:\/\/www\.sitemaps\.org\/schemas\/sitemap/i.test(content);
  if (!hasSitemapNamespace) {
    issues.push(
      'Missing sitemap namespace (xmlns="http://www.sitemaps.org/schemas/sitemap/0.9")'
    );
  }

  return {
    isValid: issues.length === 0,
    isSitemapIndex,
    urlCount,
    issues,
  };
}

/** Whole and with nothing in it, as a new shop's can be */
function isEmpty(content: string): boolean {
  return /<(?:urlset|sitemapindex)[\s/>]/i.test(content) && !isCutOff(content) && !/<(?:url|sitemap|loc)[\s/>]/i.test(content);
}

/**
 * The other sitemaps the audit asked for and could not read: robots.txt can
 * name several, and an index has its own. As the crawl read them, with no
 * request of their own.
 */
function brokenOthers(context: AuditContext, judged: unknown): BrokenSitemap[] {
  const broken = (context.sitemapDocuments ?? []).flatMap(({ url, cutOff }): BrokenSitemap[] => (cutOff ? [{ url, problem: CUT_OFF }] : []));
  for (const gap of context.sitemapGaps ?? []) {
    if (gap.kind === 'fetch-failed' && gap.damaged) broken.push({ url: gap.url, problem: DAMAGED_GZIP });
    // Where no sitemap was read, a web page is technical-sitemap-exists's to report
    if (gap.kind === 'invalid' && (!gap.html || context.sitemapContent !== undefined)) broken.push({ url: gap.url, problem: gap.html ? WEB_PAGE : gap.nested ? NESTED_INDEX : NO_SITEMAP });
  }
  return broken.filter(({ url }) => url !== judged);
}

/** The result for the sitemap that was judged, with the others that cannot be read named in it */
function withOthers(result: RuleResult, context: AuditContext): RuleResult {
  const judged = result.status === 'not-measured' && result.details?.['isFeed'] !== true ? undefined : result.details?.['url'];
  const broken = brokenOthers(context, judged);
  if (broken.length === 0) return result;
  const said = brokenSitemapsMessage(broken);
  if (result.status === 'fail') return { ...result, message: `${result.message}. ${said}`, details: { ...result.details, broken } };
  // A web page fails, as it does when it is the one judged
  const verdict = broken.some(({ problem }) => problem === WEB_PAGE) ? fail : warn;
  if (result.status === 'warn') return verdict('technical-sitemap-valid', `${result.message}. ${said}`, { ...result.details, broken });
  return verdict('technical-sitemap-valid', said, { ...(judged !== undefined && result.details), broken });
}

/** A sitemap that is there and that no search engine can read */
function isBroken(reading: SitemapReading): boolean {
  return reading.xml === null && reading.problem === 'broken-gzip';
}

const validatedOnce = oncePerList((_: string[], content: string) => validateSitemapXml(content));

/**
 * Rule: Check that sitemap has valid XML structure
 */
export const sitemapValidRule = defineRule({
  id: 'technical-sitemap-valid',
  name: 'Sitemap Valid Structure',
  description:
    'Checks that the sitemap has valid XML structure with proper elements',
  category: 'technical',
  weight: 1,
  run: async (context: AuditContext) => withOthers(await judge(context), context),
});

/** What is wrong with the one sitemap that is judged entry by entry */
async function judge(context: AuditContext): Promise<RuleResult> {
  const baseUrl = siteOriginOf(context);
  const sitemapUrl = `${baseUrl}/sitemap.xml`;
  const robotsTxtUrl = robotsTxtUrlOf(context);

  // The sitemap robots.txt names comes first: of several, the one the audit
  // read, so nothing is asked again. /sitemap.xml is the guess when it names
  // none, or one that is not there
  const named = await namedSitemaps(context);
  const notSitemaps = new Set(context.sitemapGaps?.flatMap((gap) => (gap.kind === 'invalid' ? [gap.url] : [])));
  const first = named.urls.find((url) => url === context.sitemapContentUrl || notSitemaps.has(url)) ?? named.urls[0];

  let reading: SitemapReading = { xml: null, problem: 'absent' };
  let validatedUrl = sitemapUrl;
  /** The place that gave no answer, or one that broke off */
  let silent: { url: string; why: unknown } | undefined;
  /** Places that answer with a web page */
  const htmlPages: string[] = [];
  for (const place of new Set([first ?? sitemapUrl, sitemapUrl])) {
    validatedUrl = place;
    try {
      reading = await readSitemap(context, place);
      if (reading.xml === null && reading.problem === 'html') htmlPages.push(place);
      if (reading.xml === null && reading.problem === 'no-answer') silent = { url: place, why: 'no answer, or one that broke off' };
    } catch (error) {
      rethrowIfAborted(error, context.signal);
      silent = { url: place, why: error };
    }
    if (silent || reading.xml || isBroken(reading)) break;
  }
  silent ??= reading.xml ? undefined : named.silent;

  // Google and Bing also read a list of addresses, one on each line
  const listed = reading.xml ? parseTextSitemap(reading.xml) : null;
  if (listed) {
    return pass('technical-sitemap-valid', `Sitemap is a text file that lists ${counted(listed.length, 'URL')}, one on each line`, {
      url: validatedUrl,
      isSitemapIndex: false,
      isText: true,
      urlCount: listed.length,
    });
  }

  // They read a feed that robots.txt names as well, by rules of its own
  if (reading.xml && named.urls.includes(validatedUrl) && /<(?:rss|feed|rdf:RDF)[\s>][\s\S]*<(?:channel|item|entry)[\s>]/i.test(reading.xml) && !/<(?:urlset|sitemapindex)[\s>]/i.test(reading.xml)) {
    return notMeasured('technical-sitemap-valid', 'The sitemap robots.txt names is an RSS or Atom feed, whose structure is not checked', { url: validatedUrl, isFeed: true }, 'not-applicable');
  }

  // robots.txt may name the real one: what is no sitemap at all is not judged as it
  if (named.silent && reading.xml && !/<(?:urlset|sitemapindex)[\s>]/i.test(reading.xml)) {
    return noAnswer('technical-sitemap-valid', named.silent.url, named.silent.why, { checkedUrls: [sitemapUrl, robotsTxtUrl] });
  }

  // With another sitemap there, technical-sitemap-exists has nothing to report
  if (first && htmlPages.includes(first) && (reading.xml !== null || context.sitemapContent !== undefined)) {
    return fail('technical-sitemap-valid', 'The sitemap robots.txt names answers with an HTML page, not a sitemap', {
      url: first,
      issues: ['The file is an HTML page'],
    });
  }

  if (isBroken(reading)) {
    const issue = 'The file is compressed with gzip and cannot be unpacked: it is damaged, cut short, or over 50 MB when unpacked';
    return fail('technical-sitemap-valid', 'Sitemap is a gzip file that cannot be unpacked', { url: validatedUrl, issues: [issue] });
  }

  const sitemapContent = reading.xml;
  if (!sitemapContent) {
    // The server says the file is there and what it sends cannot be read: a
    // wrong Content-Encoding, say. A request that ran out of time is not that
    if (reading.xml === null && reading.problem === 'no-answer' && reading.failure === 'network' && validatedUrl !== sitemapUrl) {
      const there = await urlServiceFor(context).status(validatedUrl);
      if (there.status === 200) {
        return warn(
          'technical-sitemap-valid',
          'Could not read the sitemap robots.txt names: the server answers 200, and the file breaks off or is damaged',
          { url: validatedUrl, checkedUrls: [sitemapUrl, robotsTxtUrl, validatedUrl] }
        );
      }
    }
    if (silent) {
      const checkedUrls = [...new Set([sitemapUrl, robotsTxtUrl, validatedUrl])];
      return noAnswer('technical-sitemap-valid', silent.url, silent.why, { checkedUrls });
    }
    return notMeasured(
      'technical-sitemap-valid',
      htmlPages.length > 0
        ? `${htmlPages[0]} answers with an HTML page, not a sitemap, so there is no structure to check; technical-sitemap-exists reports it`
        : 'No sitemap found, so there is no structure to check; technical-sitemap-exists reports it',
      { checkedUrls: [sitemapUrl, robotsTxtUrl], ...(htmlPages.length > 0 && { htmlPages }) },
      'not-applicable'
    );
  }

  // Every page of a run shares the list of URLs and the document it was read from
  const validation = context.sitemapUrls ? validatedOnce(context.sitemapUrls, sitemapContent) : validateSitemapXml(sitemapContent);

  if (validation.isValid) {
    return pass(
      'technical-sitemap-valid',
      `Sitemap has valid XML structure (${validation.urlCount} ${validation.isSitemapIndex ? 'sitemaps' : 'URLs'})`,
      {
        url: validatedUrl,
        isSitemapIndex: validation.isSitemapIndex,
        urlCount: validation.urlCount,
      }
    );
  }

  // Has issues but might still be functional
  if (validation.urlCount > 0) {
    return warn(
      'technical-sitemap-valid',
      `Sitemap has ${counted(validation.issues.length, 'validation issue')} but contains ${counted(validation.urlCount, 'entry', 'entries')}`,
      {
        url: validatedUrl,
        isSitemapIndex: validation.isSitemapIndex,
        urlCount: validation.urlCount,
        issues: validation.issues,
      }
    );
  }

  return fail(
    'technical-sitemap-valid',
    isEmpty(sitemapContent) ? 'Sitemap is empty: it lists no URLs' : 'Sitemap has invalid XML structure',
    {
      url: validatedUrl,
      issues: validation.issues,
    }
  );
}
