import type { AuditCoverage, StoredAuditResult } from '../types.js';
import { MAX_SITEMAP_CHECKS } from '../crawler/sitemap-checks.js';

/**
 * "Measured 4 of 5 pages · 1 rate-limited", or null when a run has nothing to
 * say about its coverage. One wording for every report, so the console, the
 * markdown and the agent report never disagree about coverage.
 *
 * What the crawl spent its page limit on (redirects and error pages count) and
 * what the limit left out, URLs bot protection answered, loops, redirects off the host, files that are no page, files of pages past the limit of their checks, URLs robots.txt kept out, other linked forms of a page checked,
 * sitemap URLs crawled and checked, the hosts of a crawl of several, the other
 * hosts of the domain a crawl left out, pages whose browser render did not finish and a
 * robots.txt that could not be read, sitemaps over a limit and shells a script fills are said even
 * when every page was measured: each changes what the score covers.
 */
export function coverageLine(result: StoredAuditResult): string | null {
  const coverage = result.coverage;
  if (!coverage) return null;
  const parts: string[] = [];
  if (coverage.attempted && coverage.measured !== undefined && coverage.measured < coverage.attempted) {
    parts.push(`Measured ${count(coverage.measured)} of ${count(coverage.attempted)} pages`);
    if (coverage.rateLimited) parts.push(`${count(coverage.rateLimited)} rate-limited`);
    if (coverage.failed) parts.push(`${count(coverage.failed)} failed to load`);
    if (coverage.notFetched) parts.push(`${count(coverage.notFetched)} not fetched`);
  }
  if (coverage.redirected || coverage.errorResponses) parts.push(answersClause(coverage));
  if (coverage.botProtected) parts.push(`Bot protection: ${botProtectionClause(coverage)}`);
  if (coverage.pageLimit) {
    const { limit, notCrawled } = coverage.pageLimit;
    parts.push(`Page limit: stopped at ${count(limit)} URLs (max_pages); ${count(notCrawled)} more found and not crawled`);
  }
  if (coverage.loops) parts.push(`Redirect loops: ${count(coverage.loops)}`);
  if (coverage.offHost) {
    parts.push(`Off-site redirects: ${count(coverage.offHost)} linked ${coverage.offHost === 1 ? 'URL' : 'URLs'} not scored`);
  }
  if (coverage.notHtml) parts.push(filesClause(coverage));
  if (coverage.filesNotAsked) {
    parts.push(`File checks: ${count(coverage.filesNotAsked)} ${coverage.filesNotAsked === 1 ? 'image, script or stylesheet' : 'images, scripts and stylesheets'} not asked for (${coverage.filesHostStopped ? `${count(coverage.filesHostStopped)} on a host that stopped answering or kept refusing` : 'past the limits of the checks'})`);
  }
  if (coverage.filesNotListed) parts.push(`File list: ${count(coverage.filesNotListed)} more ${coverage.filesNotListed === 1 ? 'file' : 'files'} loaded past the 500 resources recorded of a page`);
  if (coverage.robotsBlocked) {
    parts.push(`Robots.txt: ${count(coverage.robotsBlocked)} linked ${coverage.robotsBlocked === 1 ? 'URL' : 'URLs'} not crawled`);
  }
  if (coverage.formChecksEligible) parts.push(`Link forms: checked ${count(coverage.formChecks ?? 0)} of ${count(coverage.formChecksEligible)}`);
  if (coverage.sitemapEligible || coverage.sitemapPages) parts.push(sitemapClause(coverage));
  if (coverage.hosts?.length) parts.push(hostsClause(coverage.hosts));
  if (coverage.outOfScope?.length) parts.push(outOfScopeClause(coverage));
  if (coverage.notRendered) parts.push(renderClause(coverage));
  if (coverage.robotsTxtProblem) parts.push(robotsProblemClause(coverage.robotsTxtProblem, Boolean(coverage.attempted)));
  if (coverage.sitemapProblems?.length) parts.push(sitemapProblemsClause(coverage.sitemapProblems));
  if (coverage.sitemapsNotRead || coverage.sitemapUrlLimit) parts.push(sitemapLimitClause(coverage));
  if (coverage.shellPages) parts.push(shellClause(coverage));
  return parts.length > 0 ? parts.join(' · ') : null;
}

/** Error pages a coverage line names; the JSON report lists them all */
const NAMED_ERROR_PAGES = 3;

/** " (https://example.com/a, https://example.com/b)": which URLs answered an error, or nothing when the audit did not keep them */
export function errorPagesNamed(coverage: AuditCoverage): string {
  const named = (coverage.errorPages ?? coverage.errorPagesSample ?? []).slice(0, NAMED_ERROR_PAGES);
  if (named.length === 0) return '';
  const more = (coverage.errorResponses ?? named.length) - named.length;
  return ` (${named.join(', ')}${more > 0 ? ` and ${count(more)} more` : ''})`;
}

/** "19 of those URLs were answered by a protection page, so what the site serves there was not measured (https://example.com/a and 18 more)" */
export function botProtectionClause(coverage: AuditCoverage): string {
  const total = coverage.botProtected ?? 0;
  const named = (coverage.botProtectedSample ?? []).slice(0, NAMED_ERROR_PAGES);
  const more = total > named.length ? ` and ${count(total - named.length)} more` : '';
  return `${count(total)} ${total === 1 ? 'URL was' : 'URLs were'} answered by a protection page, so what the site serves there was not measured${named.length > 0 ? ` (${named.join(', ')}${more})` : ''}`;
}

/**
 * What became of the redirects that are judged like pages, or nothing when
 * there are none: without it the rules show more pages than the line does.
 */
export function redirectsJudgedNote({ redirectsJudged: judged, redirected }: AuditCoverage): string {
  if (!judged) return '';
  return ` (${judged === redirected ? '' : `${count(judged)} of them `}judged as that page, which the crawl has under no other address)`;
}

/** "Of 5,000 URLs: 4,500 pages, 250 redirected to a page, 250 answered 4xx or 5xx" */
function answersClause(coverage: AuditCoverage): string {
  const measured = coverage.measured ?? 0;
  const { redirected = 0, errorResponses = 0 } = coverage;
  const pages = measured - redirected - errorResponses;
  const what = [`${count(pages)} ${pages === 1 ? 'page' : 'pages'}`];
  if (redirected) what.push(`${count(redirected)} redirected to a page${redirectsJudgedNote(coverage)}`);
  if (errorResponses) what.push(`${count(errorResponses)} answered 4xx or 5xx${errorPagesNamed(coverage)}`);
  return `Of ${count(measured)} ${measured === 1 ? 'URL' : 'URLs'}: ${what.join(', ')}`;
}

/**
 * "Sitemap: checked 10 of 2,340 URLs the crawl did not reach (limit:
 * max_pages)"; the limit is named only when it left URLs out, and URLs the
 * time limit left unchecked are counted, as are those skipped because the
 * crawl had given up on their host (the planned checks the two leave over)
 */
function sitemapClause(coverage: AuditCoverage): string {
  const eligible = coverage.sitemapEligible ?? 0;
  const crawled = coverage.sitemapPages ?? 0;
  const crawledNote = `crawled ${count(crawled)} ${crawled === 1 ? 'page' : 'pages'} no link leads to`;
  if (!eligible) return `Sitemap: ${crawledNote}`;
  const cap = coverage.sitemapCap ?? eligible;
  const notChecked = coverage.sitemapNotChecked ?? 0;
  const givenUp = Math.min(eligible, cap) - (coverage.sitemapChecked ?? 0) - notChecked;
  const notes: string[] = [];
  if (eligible > cap) notes.push(`limit: ${cap >= MAX_SITEMAP_CHECKS ? MAX_SITEMAP_CHECKS : 'max_pages'}`);
  if (notChecked) notes.push(`${count(notChecked)} not checked before the time limit`);
  if (givenUp > 0) notes.push(`${count(givenUp)} on a host the crawl gave up on`);
  const tail = notes.length > 0 ? ` (${notes.join('; ')})` : '';
  return `Sitemap: ${crawled ? `${crawledNote}, ` : ''}checked ${count(coverage.sitemapChecked ?? 0)} of ${count(eligible)} ${eligible === 1 ? 'URL' : 'URLs'} the crawl did not reach${tail}`;
}

/** "Files: 2 linked URLs are not HTML pages, listed and not scored (https://a.test/feed application/rss+xml, https://a.test/data application/json)" */
function filesClause(coverage: AuditCoverage): string {
  const total = coverage.notHtml ?? 0;
  const named = (coverage.notHtmlSample ?? []).slice(0, NAMED_PAGES).map(({ url, contentType }) => `${url} ${contentType?.split(';')[0] ?? 'no type'}`);
  const more = total > named.length ? ` and ${count(total - named.length)} more` : '';
  return `Files: ${count(total)} linked ${total === 1 ? 'URL is not an HTML page' : 'URLs are not HTML pages'}, listed and not scored${named.length > 0 ? ` (${named.join(', ')}${more})` : ''}`;
}

/** URLs the line names before it says "and N more" */
const NAMED_PAGES = 3;

/** Hosts the line names before it says "and N more" */
const NAMED_HOSTS = 5;

/** "Hosts: www.example.com 400 pages, support.example.com 962 pages and 3 more" */
export function hostsClause(hosts: NonNullable<AuditCoverage['hosts']>): string {
  const named = hosts.slice(0, NAMED_HOSTS).map(({ host, pages, robotsTxtProblem, notCrawled }) => {
    const notes = [
      notCrawled ? `${count(notCrawled)} more found, over its limit` : '',
      robotsTxtProblem ? 'robots.txt could not be read' : '',
    ].filter(Boolean);
    return `${host} ${count(pages)} ${pages === 1 ? 'page' : 'pages'}${notes.length > 0 ? ` (${notes.join('; ')})` : ''}`;
  });
  const more = hosts.length - named.length;
  return `Hosts: ${named.join(', ')}${more > 0 ? ` and ${count(more)} more` : ''}`;
}

/**
 * "Not crawled (other hosts of this domain): support.example.com (962 pages
 * link to it) and 4 more; include them with --include-subdomains". Hosts the
 * run was told to leave out say so, and the flag is not offered for them.
 */
export function outOfScopeClause(coverage: AuditCoverage): string {
  const hosts = coverage.outOfScope ?? [];
  const named = hosts.slice(0, NAMED_HOSTS).map(
    ({ host, pages, excluded }) =>
      `${host} (${count(pages)} ${pages === 1 ? 'page links' : 'pages link'} to it${excluded ? '; in exclude_hosts' : ''})`
  );
  const more = (coverage.outOfScopeHosts ?? hosts.length) - named.length;
  const hint = hosts.some((host) => !host.excluded) ? '; include them with --include-subdomains' : '';
  return `Not crawled (other hosts of this domain): ${named.join(', ')}${more > 0 ? ` and ${count(more)} more` : ''}${hint}`;
}

/** "Render: 2 pages not measured, 1 stopped at the time limit (https://a.test/x, https://a.test/y)" */
function renderClause(coverage: AuditCoverage): string {
  const total = coverage.notRendered ?? 0;
  const limited = coverage.renderTimeLimited ?? 0;
  const urls = (coverage.notRenderedSample ?? []).slice(0, NAMED_PAGES).map((row) => row.url);
  const more = total > urls.length ? ` and ${count(total - urls.length)} more` : '';
  const why = limited === 0 ? '' : limited === total ? ', stopped at the time limit' : `, ${count(limited)} stopped at the time limit`;
  return `Render: ${count(total)} ${total === 1 ? 'page' : 'pages'} not measured${why}${urls.length > 0 ? ` (${urls.join(', ')}${more})` : ''}`;
}

function count(n: number): string {
  return n.toLocaleString('en-US');
}

/** "https://example.com/sitemap.xml did not answer: pages only it lists were not crawled" */
function sitemapProblemsClause([first, ...rest]: NonNullable<AuditCoverage['sitemapProblems']>): string {
  const what = first.problem === 'no answer' ? 'did not answer' : `answered ${first.problem}`;
  const more = rest.length > 0 ? `, nor could ${count(rest.length)} more ${rest.length === 1 ? 'sitemap' : 'sitemaps'} be read` : '';
  return `Sitemap: ${first.url} ${what}${more}; pages only listed there were not crawled`;
}

/** "Sitemap limit: 48,969 sitemaps were not read and URLs past 50,000 were dropped, so pages only listed there may be missing" */
function sitemapLimitClause({ sitemapsNotRead: notRead, sitemapUrlLimit: limit }: AuditCoverage): string {
  const left = [
    ...(notRead ? [`${count(notRead)} ${notRead === 1 ? 'sitemap was' : 'sitemaps were'} not read`] : []),
    ...(limit ? [`URLs past ${count(limit)} were dropped`] : []),
  ];
  return `Sitemap limit: ${left.join(' and ')}, so pages only listed there may be missing`;
}

/** "11 of 11 pages are a shell that a script fills, so what they hold was not read: run again with --render" */
function shellClause({ shellPages: shells = 0, measured, redirected = 0, redirectsJudged = 0, errorResponses = 0 }: AuditCoverage): string {
  const what = (one: boolean) => `${one ? 'is' : 'are'} a shell that a script fills, so what ${one ? 'it holds' : 'they hold'} was not read: run again with --render`;
  if (measured === undefined) return `The page ${what(true)}`;
  const pages = Math.max(shells, measured - (redirected - redirectsJudged) - errorResponses);
  return `${count(shells)} of ${count(pages)} ${pages === 1 ? 'page' : 'pages'} ${what(shells === 1)}`;
}

/** "robots.txt returned 503: crawled as if absent; robots checks not measured" */
function robotsProblemClause(problem: NonNullable<AuditCoverage['robotsTxtProblem']>, crawled: boolean): string {
  const what = /^HTTP \d+$/.test(problem.problem)
    ? `returned ${problem.problem.slice(5)}`
    : problem.problem === 'timed out'
      ? 'timed out'
      : problem.problem === 'endless redirects'
        ? 'keeps redirecting'
        : 'could not be reached';
  return `robots.txt ${what}: ${crawled ? 'crawled as if absent; ' : ''}robots checks not measured`;
}
