/**
 * What a crawl learned about the site as a whole: hosts that slowed it down,
 * broken external links by target, and which pages the internal links favour.
 * Crawl audits only; older audits without these extras show nothing.
 */
import { UrlWords } from './UrlText.js';
import { Link } from 'react-router-dom';
import type { ExternalLinksExtras, LinkScoreSummary, StoredAuditResult } from '../../src/types.js';
import { botProtectionClause, errorPagesNamed, redirectsJudgedNote } from '../../src/reporters/coverage-line.js';
import { coversSeveralHosts, pageLabel } from '../../src/pages/page-label.js';
import { HostsCovered } from './HostsCovered.js';
import { LivePage } from './LivePage.js';
import { safeHref } from '../lib/format.js';
import { pageHref } from '../lib/page-links.js';
import { coverageText } from '../lib/audit-state.js';

interface CrawlExtras {
  rateLimitedPages?: number;
  rateLimitedHosts?: Array<{ host: string; pages: number }>;
  givenUpHosts?: Array<{ host: string; reason: 'refused' | 'silent'; status?: number; notAsked: number }>;
  notFetched?: number;
  abandonedHosts?: string[];
  stoppedByDeadline?: boolean;
  stoppedByMemory?: boolean;
  crawlDelayApplied?: { host: string; delayMs: number } | null;
  startUrlWarning?: string;
}

function UrlLink({ url }: { url: string }) {
  const href = safeHref(url);
  return href ? (
    <a href={href} target="_blank" rel="noopener noreferrer" className="hover:underline" style={{ color: 'var(--color-accent)', overflowWrap: 'anywhere' }}>
      <UrlWords url={url} />
    </a>
  ) : (
    <span style={{ overflowWrap: 'anywhere' }}><UrlWords url={url} /></span>
  );
}

/** A page of this audit: what was stored about it, with the live page beside it */
function AuditedPage({ url, label, auditId }: { url: string; label?: string; auditId?: string }) {
  if (!auditId) return <UrlLink url={url} />;
  return (
    <span className="inline-flex items-baseline gap-1 [overflow-wrap:anywhere]">
      <Link to={pageHref(auditId, url)} title={url} className="underline underline-offset-[3px]">
        <UrlWords url={label ?? url} />
      </Link>
      <LivePage url={url} />
    </span>
  );
}

function Subheading({ children }: { children: React.ReactNode }) {
  return (
    <h3 className="text-sm font-semibold mt-4 mb-2" style={{ color: 'var(--color-text)' }}>
      {children}
    </h3>
  );
}

/** Whether the audit has anything to say here */
export const hasSiteSection = (result: StoredAuditResult): boolean =>
  Boolean(result.extras?.['crawl'] || result.extras?.externalLinks || result.extras?.linkScoreSummary || coverageText(result));

/** Its answer, for the closed row it is in */
export function siteAnswer(result: StoredAuditResult): string {
  const external = result.extras?.externalLinks as ExternalLinksExtras | undefined;
  const hosts = result.coverage?.hosts?.filter(({ pages }) => pages > 0).length ?? 0;
  return [
    hosts > 1 && `${hosts} hosts`,
    external && `${external.checked.toLocaleString('en-US')} external links checked, ${external.broken === 0 ? 'none' : external.broken.toLocaleString('en-US')} broken`,
    result.extras?.linkScoreSummary && 'the pages by Link Score',
    result.extras?.['crawl'] && 'what the crawl met',
  ].filter(Boolean).join(' · ') || 'How much of the site was read';
}

export function SiteSection({ result, auditId, bare = false }: { result: StoredAuditResult; /** Given when the audit keeps its pages */ auditId?: string; /** Inside a row that has its name and its address */ bare?: boolean }) {
  const crawl = result.extras?.['crawl'] as CrawlExtras | undefined;
  const external = result.extras?.externalLinks as ExternalLinksExtras | undefined;
  const links = result.extras?.linkScoreSummary as LinkScoreSummary | undefined;
  const asReported = coverageText(result);
  if (!hasSiteSection(result)) return null;

  const coverage = result.coverage;
  const severalHosts = coversSeveralHosts(result);
  const crawlNotes = [
    crawl?.startUrlWarning && `The ${crawl.startUrlWarning}.`,
    coverage?.redirected || coverage?.errorResponses
      ? `Of ${(coverage.measured ?? 0).toLocaleString('en-US')} URLs, ${(coverage.redirected ?? 0).toLocaleString('en-US')} redirected to a page${redirectsJudgedNote(coverage)} and ${(coverage.errorResponses ?? 0).toLocaleString('en-US')} answered 4xx or 5xx${errorPagesNamed(coverage)}.`
      : null,
    coverage?.botProtected ? `${botProtectionClause(coverage)}.` : null,
    coverage?.pageLimit
      ? `The crawl stopped at its limit of ${coverage.pageLimit.limit.toLocaleString('en-US')} URLs; ${coverage.pageLimit.notCrawled.toLocaleString('en-US')} more were found and not crawled.`
      : null,
    coverage?.loops ? `${coverage.loops} URL${coverage.loops === 1 ? ' redirects' : 's redirect'} in a loop; only the loop was scored.` : null,
    coverage?.offHost
      ? `${coverage.offHost} linked URL${coverage.offHost === 1 ? ' redirects' : 's redirect'} to another site; ${coverage.offHost === 1 ? 'that page was' : 'those pages were'} not scored.`
      : null,
    coverage?.notHtml
      ? `${coverage.notHtml} linked URL${coverage.notHtml === 1 ? ' is a file, not an HTML page; it is' : 's are files, not HTML pages; they are'} listed under Pages and not scored.`
      : null,
    coverage?.robotsBlocked
      ? `robots.txt kept the crawl from ${coverage.robotsBlocked} linked URL${coverage.robotsBlocked === 1 ? '' : 's'}.`
      : null,
    coverage?.formChecksEligible
      ? `Pages were linked in ${coverage.formChecksEligible} other form${coverage.formChecksEligible === 1 ? '' : 's'} (such as /a beside /a/); ${coverage.formChecks ?? 0} ${coverage.formChecks === 1 ? 'was' : 'were'} checked.`
      : null,
    coverage?.sitemapPages
      ? `The sitemap lists ${coverage.sitemapPages.toLocaleString('en-US')} page${coverage.sitemapPages === 1 ? '' : 's'} no link leads to; ${coverage.sitemapPages === 1 ? 'it was' : 'they were'} crawled and scored.`
      : null,
    coverage?.sitemapEligible
      ? `The sitemap lists ${coverage.sitemapEligible.toLocaleString('en-US')} URL${coverage.sitemapEligible === 1 ? '' : 's'} the crawl did not reach; ${(coverage.sitemapChecked ?? 0).toLocaleString('en-US')} ${coverage.sitemapChecked === 1 ? 'was' : 'were'} checked for their status${coverage.sitemapNotChecked ? `, ${coverage.sitemapNotChecked} left for the time limit` : ''}.`
      : null,
    crawl?.crawlDelayApplied && `${crawl.crawlDelayApplied.host} asked for ${crawl.crawlDelayApplied.delayMs / 1000} s between requests; the crawl waited.`,
    ...(crawl?.rateLimitedHosts ?? []).map((h) => `${h.host} rate-limited ${h.pages} page${h.pages === 1 ? '' : 's'}; they were not scored.`),
    ...(crawl?.abandonedHosts ?? []).map((host) => `${host} kept failing; the crawl stopped asking it.`),
    ...(crawl?.givenUpHosts ?? []).map(
      ({ host, reason, status, notAsked }) =>
        `${host} ${reason === 'refused' ? `kept refusing requests (HTTP ${status})` : 'did not answer'}; ${notAsked.toLocaleString('en-US')} more request${notAsked === 1 ? ' to it was' : 's to it were'} not made, and the links and images they check are not verified.`
    ),
    crawl?.stoppedByDeadline && 'The crawl reached its time limit and scored the pages it had.',
    crawl?.stoppedByMemory && 'The crawl stopped near the memory limit and scored the pages it had.',
    crawl?.notFetched ? `${crawl.notFetched} queued page${crawl.notFetched === 1 ? ' was' : 's were'} not fetched.` : null,
  ].filter(Boolean) as string[];

  return (
    <section id={bare ? undefined : 'site'} className="scroll-mt-4">
      {!bare && (
        <h2 className="text-xl leading-7 font-semibold tracking-[-0.01em]" style={{ color: 'var(--color-text)' }}>
          Site
        </h2>
      )}

      {crawlNotes.length > 0 && (
        <ul className="mt-2 space-y-1 text-sm" style={{ color: 'var(--color-text-secondary)' }}>
          {crawlNotes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}

      <HostsCovered hosts={coverage?.hosts} outOfScope={coverage?.outOfScope} outOfScopeHosts={coverage?.outOfScopeHosts} auditId={auditId} />

      {asReported && (
        <details className="mt-3 text-[13px]">
          <summary className="cursor-pointer underline underline-offset-[3px] w-fit">Coverage in one line, as the reports print it</summary>
          <p className="mt-2 figure text-xs text-[var(--color-text-secondary)] max-w-[90ch] [overflow-wrap:anywhere]">{asReported}</p>
        </details>
      )}

      {external && (
        <>
          <Subheading>Broken external links</Subheading>
          {external.broken === 0 ? (
            <p className="text-sm" style={{ color: 'var(--color-text-secondary)' }}>
              No broken external links. {external.checked.toLocaleString()} checked
              {external.couldNotVerify > 0 && `, ${external.couldNotVerify} could not be verified`}
              {external.notChecked > 0 && `, ${external.notChecked} not checked`}.
            </p>
          ) : (
            <div className="relative overflow-x-auto">
              <table className="tbl text-[13px]">
                <thead>
                  <tr>
                    <th scope="col">Target</th>
                    <th scope="col">Answer</th>
                    <th scope="col">Linked from</th>
                  </tr>
                </thead>
                <tbody>
                  {external.brokenTargets.slice(0, 50).map((target) => (
                    <tr key={target.url}>
                      <td><UrlLink url={target.url} /></td>
                      <td style={{ color: 'var(--color-fail)' }}>{target.reason}</td>
                      <td style={{ color: 'var(--color-text-secondary)' }}>
                        <details>
                          <summary className="cursor-pointer">{target.linkedFromCount.toLocaleString()} page{target.linkedFromCount === 1 ? '' : 's'}</summary>
                          <ul className="mt-1 space-y-0.5">
                            {target.linkedFrom.map((page) => (
                              <li key={page}><AuditedPage url={page} auditId={auditId} /></li>
                            ))}
                          </ul>
                        </details>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {external.broken > 50 && (
                <p className="text-xs mt-1" style={{ color: 'var(--color-text-muted)' }}>
                  showing 50 of {external.broken.toLocaleString()}; export JSON for the rest
                </p>
              )}
            </div>
          )}
        </>
      )}

      {links && links.pages >= 5 && (
        <>
          <Subheading>Pages by Link Score</Subheading>
          <p className="text-xs mb-2" style={{ color: 'var(--color-text-muted)' }}>
            100 = the most strongly linked page in this crawl. A measure, not a score: it changes nothing above.
          </p>
          <div className="grid gap-4 md:grid-cols-2">
            <ScoreList title="Best linked" pages={links.top} withHost={severalHosts} auditId={auditId} />
            {links.lowestIndexable.length > 0 && (
              <ScoreList title="Link to these pages from stronger ones" pages={links.lowestIndexable} withHost={severalHosts} auditId={auditId} />
            )}
          </div>
        </>
      )}
    </section>
  );
}

function ScoreList({ title, pages, withHost, auditId }: { title: string; pages: LinkScoreSummary['top']; withHost: boolean; auditId?: string }) {
  return (
    <div>
      <p className="text-xs font-medium mb-1" style={{ color: 'var(--color-text-secondary)' }}>{title}</p>
      <ol className="text-sm space-y-0.5">
        {pages.map((page) => (
          <li key={page.url} className="flex gap-3">
            <span className="tabular-nums w-10 text-right" style={{ color: 'var(--color-text)' }}>{page.score.toFixed(1)}</span>
            {auditId ? (
              <AuditedPage url={page.url} label={pageLabel(page.url, withHost)} auditId={auditId} />
            ) : (
              <span title={page.url} style={{ color: 'var(--color-text-secondary)', overflowWrap: 'anywhere' }}><UrlWords url={pageLabel(page.url, withHost)} /></span>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}
