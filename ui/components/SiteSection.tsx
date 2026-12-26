/**
 * What a crawl learned about the site as a whole: hosts that slowed it down,
 * broken external links by target, and which pages the internal links favour.
 * Crawl audits only; older audits without these extras show nothing.
 */
import type { AuditResult } from '../../src/types.js';
import type { ExternalLinksExtras } from '../../src/site/external-links.js';
import type { LinkScoreSummary } from '../../src/site/link-score.js';
import { HostsCovered } from './HostsCovered.js';
import { safeHref } from '../lib/format.js';

interface CrawlExtras {
  rateLimitedPages?: number;
  rateLimitedHosts?: Array<{ host: string; pages: number }>;
  notFetched?: number;
  abandonedHosts?: string[];
  stoppedByDeadline?: boolean;
  stoppedByMemory?: boolean;
  crawlDelayApplied?: { host: string; delayMs: number } | null;
  startUrlWarning?: string;
}

/** A page's path, after its host when the crawl covered several: "/" is a page of each */
const place = (url: string, withHost: boolean) => {
  try {
    const { host, pathname } = new URL(url);
    return withHost ? host + pathname : pathname;
  } catch {
    return url;
  }
};

function UrlLink({ url }: { url: string }) {
  const href = safeHref(url);
  return href ? (
    <a href={href} target="_blank" rel="noopener noreferrer" className="hover:underline" style={{ color: 'var(--color-accent)', overflowWrap: 'anywhere' }}>
      {url}
    </a>
  ) : (
    <span style={{ overflowWrap: 'anywhere' }}>{url}</span>
  );
}

function Subheading({ children }: { children: React.ReactNode }) {
  return (
    <h4 className="text-sm font-semibold mt-4 mb-2" style={{ color: 'var(--color-text)' }}>
      {children}
    </h4>
  );
}

export function SiteSection({ result }: { result: AuditResult }) {
  const crawl = result.extras?.['crawl'] as CrawlExtras | undefined;
  const external = result.extras?.externalLinks as ExternalLinksExtras | undefined;
  const links = result.extras?.linkScoreSummary as LinkScoreSummary | undefined;
  if (!crawl && !external && !links) return null;

  const coverage = result.coverage;
  const severalHosts = (coverage?.hosts?.length ?? 0) > 1;
  const crawlNotes = [
    crawl?.startUrlWarning && `The ${crawl.startUrlWarning}.`,
    coverage?.redirected || coverage?.errorResponses
      ? `Of ${(coverage.measured ?? 0).toLocaleString('en-US')} URLs, ${(coverage.redirected ?? 0).toLocaleString('en-US')} redirected to a page and ${(coverage.errorResponses ?? 0).toLocaleString('en-US')} answered 4xx or 5xx.`
      : null,
    coverage?.pageLimit
      ? `The crawl stopped at its limit of ${coverage.pageLimit.limit.toLocaleString('en-US')} URLs; ${coverage.pageLimit.notCrawled.toLocaleString('en-US')} more were found and not crawled.`
      : null,
    coverage?.loops ? `${coverage.loops} URL${coverage.loops === 1 ? ' redirects' : 's redirect'} in a loop; only the loop was scored.` : null,
    coverage?.offHost
      ? `${coverage.offHost} linked URL${coverage.offHost === 1 ? ' redirects' : 's redirect'} to another site; ${coverage.offHost === 1 ? 'that page was' : 'those pages were'} not scored.`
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
    crawl?.stoppedByDeadline && 'The crawl reached its time limit and scored the pages it had.',
    crawl?.stoppedByMemory && 'The crawl stopped near the memory limit and scored the pages it had.',
    crawl?.notFetched ? `${crawl.notFetched} queued page${crawl.notFetched === 1 ? ' was' : 's were'} not fetched.` : null,
  ].filter(Boolean) as string[];

  return (
    <section id="site" className="scroll-mt-4">
      <h3 className="text-xl leading-7 font-semibold tracking-[-0.01em]" style={{ color: 'var(--color-text)' }}>
        Site
      </h3>

      {crawlNotes.length > 0 && (
        <ul className="mt-2 space-y-1 text-sm" style={{ color: 'var(--color-text-secondary)' }}>
          {crawlNotes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}

      <HostsCovered hosts={coverage?.hosts} outOfScope={coverage?.outOfScope} outOfScopeHosts={coverage?.outOfScopeHosts} />

      {external && (
        <>
          <Subheading>Broken external links</Subheading>
          {external.broken === 0 ? (
            <p className="text-sm" style={{ color: 'var(--color-text-secondary)' }}>
              No broken external links. {external.checked} checked
              {external.couldNotVerify > 0 && `, ${external.couldNotVerify} could not be verified`}
              {external.notChecked > 0 && `, ${external.notChecked} not checked`}.
            </p>
          ) : (
            <div className="overflow-x-auto">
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
                          <summary className="cursor-pointer">{target.linkedFromCount} page{target.linkedFromCount === 1 ? '' : 's'}</summary>
                          <ul className="mt-1 space-y-0.5">
                            {target.linkedFrom.map((page) => (
                              <li key={page}><UrlLink url={page} /></li>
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
                  showing 50 of {external.broken}; export JSON for the rest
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
            <ScoreList title="Best linked" pages={links.top} withHost={severalHosts} />
            {links.lowestIndexable.length > 0 && (
              <ScoreList title="Link to these pages from stronger ones" pages={links.lowestIndexable} withHost={severalHosts} />
            )}
          </div>
        </>
      )}
    </section>
  );
}

function ScoreList({ title, pages, withHost }: { title: string; pages: LinkScoreSummary['top']; withHost: boolean }) {
  return (
    <div>
      <p className="text-xs font-medium mb-1" style={{ color: 'var(--color-text-secondary)' }}>{title}</p>
      <ol className="text-sm space-y-0.5">
        {pages.map((page) => (
          <li key={page.url} className="flex gap-3">
            <span className="tabular-nums w-10 text-right" style={{ color: 'var(--color-text)' }}>{page.score.toFixed(1)}</span>
            <span title={page.url} style={{ color: 'var(--color-text-secondary)', overflowWrap: 'anywhere' }}>{place(page.url, withHost)}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
