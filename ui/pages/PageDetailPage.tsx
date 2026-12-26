/**
 * Everything one audit stored about one page: its facts, what every check
 * said, each number beside the limit it is held to, and the same page in the
 * site's other audits. What is not stored is said, never shown as nothing.
 */

import type { ReactNode } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { getReads } from '../lib/api-client.js';
import { useAsync } from '../lib/hooks.js';
import { formatDate, safeHref } from '../lib/format.js';
import { pageDiffHref, pageHref, pageHtmlHref, pagesHref } from '../lib/page-links.js';
import { plainMessage } from '../components/source/model.js';
import { pageValue } from '../lib/page-list.js';
import { PageError } from '../components/PageError.js';
import { RuleCard } from '../components/RuleCard.js';
import { Status } from '../components/Status.js';
import { PageHeader } from '../components/page/PageHeader.js';
import { Section, count, metricValue } from '../components/compare/words.js';
import { PAGE_FIELD_GROUPS, pageField } from '../../src/storage/audits-db/page-explorer-model.js';
import type { NotMeasuredReason } from '../../src/types.js';
import type { PageLimit } from '../../src/page-limits.js';
import type { PageDetailDto, PageNumber } from '../../electron/shared/ipc-types.js';

export function PageDetailPage() {
  const { id = '' } = useParams();
  const [params] = useSearchParams();
  const url = params.get('url') ?? '';
  const detail = useAsync(async () => (url ? getReads().getPageDetail(id, url) : null), [id, url]);

  if (detail.serverGone) return <PageError kind="server-gone" onRetry={detail.reload} />;
  if (detail.stale) return <PageError kind="stale-session" />;
  if (detail.error) return <PageError kind="read-failed" title="The page could not be read" message={detail.error} onRetry={detail.reload} />;
  if (detail.loading && !detail.data) return <p className="max-w-[var(--content-max-width)] mx-auto p-6 text-sm text-[var(--color-text-muted)]">Reading the page…</p>;
  if (!detail.data) return <PageError kind="not-found" message={url ? `This audit is not stored, or it did not request ${url}.` : 'This address names no page.'} />;

  return (
    <div className="max-w-[var(--content-max-width)] mx-auto px-4 md:px-6 py-4">
      <PageDetailView detail={detail.data} />
    </div>
  );
}

const named = (field: string, value: string | null): string => pageValue(value, pageField(field)!) ?? 'not known';

export function PageDetailView({ detail }: { detail: PageDetailDto }) {
  const { audit, url, page, notice } = detail;
  const redirected = page !== null && page.redirects > 0 && page.state === 'audited';
  const status = page?.firstStatus || page?.statusCode || null;
  return (
    <>
      <PageHeader auditId={audit.auditId} url={url} current="facts">
        <p className="mt-1 figure text-xs text-[var(--color-text-muted)]">
          {page && (
            <>
              <span style={status !== null && status >= 400 ? { color: 'var(--color-fail)' } : undefined}>{status ?? 'no answer'}</span>
              {' · '}
              {redirected ? 'redirects' : named('indexability', page.indexability).toLowerCase()}
              {' · '}
            </>
          )}
          audited {formatDate(audit.startedAt)}
        </p>
      </PageHeader>
      {notice && <p className="text-[13px] text-[var(--color-text-secondary)] max-w-[80ch]">{notice}</p>}
      {page && <Facts detail={detail} />}
      <Issues detail={detail} />
      {detail.numbers.length > 0 && <Numbers numbers={detail.numbers} />}
      <History detail={detail} />
    </>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <tr>
      <th scope="row" className="w-[112px] md:w-[190px] normal-case! tracking-normal! font-sans! text-[13px]! text-[var(--color-text-secondary)]!">
        {label}
      </th>
      <td className="[overflow-wrap:anywhere]">{children}</td>
    </tr>
  );
}

const Muted = ({ children }: { children: ReactNode }) => <span className="text-[var(--color-text-muted)]">{children}</span>;
const Outside = ({ url }: { url: string }) => (
  <a href={safeHref(url)} target="_blank" rel="noreferrer" className="font-mono underline-offset-[3px] hover:underline">
    {url}
  </a>
);

function Facts({ detail }: { detail: PageDetailDto }) {
  const { audit, url, html, linkScore, robots, sitemap } = detail;
  const page = detail.page!;
  const redirected = page.redirects > 0;
  const read = page.state === 'audited';
  const written = (value: string | null) => (value ? value : read ? <Muted>none</Muted> : <Muted>not read</Muted>);
  const links = (value: number | null, one: string, many: string) => (value === null ? null : `${count(value)} ${value === 1 ? one : many}`);
  const inlinks = links(page.inlinks, 'page of the site links here', 'pages of the site link here');
  const outlinks = [
    links(page.outlinks, 'page of the site', 'pages of the site'),
    links(page.externalLinks, 'link to another site', 'links to other sites'),
  ].filter(Boolean);
  return (
    <Section title="The page">
      <div className="relative overflow-x-auto">
        <table className="tbl text-[13px]">
          <tbody>
            <Fact label="Status">
              {page.state !== 'audited' && <>{named('state', page.state)}{page.error && `: ${page.error}`}. </>}
              {page.firstStatus ? <span className="figure" style={page.firstStatus >= 400 ? { color: 'var(--color-fail)' } : undefined}>{page.firstStatus}</span> : page.state === 'audited' && <Muted>no answer</Muted>}
            </Fact>
            {redirected && (
              <Fact label="Redirects">
                <span className="figure">{page.firstStatus}</span> to {page.redirectTarget ? <Outside url={page.redirectTarget} /> : 'another address'}
                {page.redirects > 1 && <>, then {page.redirects === 2 ? 'one more redirect' : `${page.redirects - 1} more redirects`}</>}
                {page.finalUrl && (
                  <>
                    . Ends at {page.finalUrl === page.redirectTarget ? 'that address' : <Outside url={page.finalUrl} />} with <span className="figure">{page.statusCode || 'no answer'}</span>
                  </>
                )}
                .{' '}
                <Muted>
                  Everything below is of the page it ends at.{page.redirects > 1 && ' The addresses in between are not stored.'}
                </Muted>
              </Fact>
            )}
            <Fact label="Indexability">
              {named('indexability', page.indexability)}
              {page.indexabilityReason && <Muted> ({page.indexabilityReason})</Muted>}
              {page.nofollow && <Muted> · its links are not to be followed (nofollow)</Muted>}
            </Fact>
            <Fact label="robots.txt">
              {robots.state === 'allowed' ? (
                <>Googlebot may fetch it{robots.pattern && <Muted> (Allow: <span className="font-mono">{robots.pattern}</span>)</Muted>}</>
              ) : robots.state === 'disallowed' ? (
                <>
                  Googlebot may not fetch it (Disallow: <span className="font-mono">{robots.pattern}</span>)
                </>
              ) : (
                <Muted>{robots.state === 'no-file' ? 'The site has none, so everything may be fetched' : robots.state === 'unreadable' ? 'It could not be read during this audit' : 'Not stored for this audit'}</Muted>
              )}
            </Fact>
            <Fact label="Sitemap">
              {sitemap.listed ? (
                'Listed'
              ) : sitemap.listed === false ? (
                <>Not listed{sitemap.complete === false && <Muted> in what could be read of the sitemaps</Muted>}</>
              ) : (
                <Muted>{sitemap.found === false ? 'The site has none' : 'Not known: this audit read no sitemap'}</Muted>
              )}
            </Fact>
            <Fact label="Title">{written(page.title)}</Fact>
            <Fact label="Meta description">{written(page.description)}</Fact>
            <Fact label="H1">{written(page.h1)}</Fact>
            <Fact label="Canonical">{page.canonical ? page.canonical === (page.finalUrl ?? url) ? 'Names this page' : <Outside url={page.canonical} /> : written(null)}</Fact>
            <Fact label="Links to it">
              {page.depth === null ? null : page.depth === 0 ? 'The start page. ' : `${count(page.depth)} ${page.depth === 1 ? 'click' : 'clicks'} from the start page. `}
              {inlinks === null ? <Muted>How many pages link here is not known: a crawl counts it at its end.</Muted> : `${inlinks}.`}
              {linkScore !== null && <> Link Score <span className="figure">{linkScore.toLocaleString('en-US', { maximumFractionDigits: 1 })}</span>.</>}
              {Boolean(page.inlinks) && <Muted> Which ones is not stored.</Muted>}
            </Fact>
            <Fact label="Links from it">{outlinks.length > 0 ? `${outlinks.join(', ')}.` : <Muted>not known</Muted>}</Fact>
            <Fact label="Language and kind">
              {[page.lang, page.pageKind, page.contentType].filter(Boolean).join(' · ') || <Muted>not known</Muted>}
            </Fact>
            <Fact label="Browser render">{page.render ? named('render_state', page.render) : <Muted>not stored</Muted>}</Fact>
            <Fact label="Stored HTML">
              {html.source ? (
                <span className="flex flex-wrap gap-x-4 gap-y-1.5">
                  <Link className="underline underline-offset-[3px]" to={pageHtmlHref(audit.auditId, url)}>
                    View stored HTML
                  </Link>
                  {html.rendered && (
                    <Link className="underline underline-offset-[3px]" to={`${pageHtmlHref(audit.auditId, url)}&document=rendered`}>
                      View the rendered page
                    </Link>
                  )}
                  <Link className="underline underline-offset-[3px]" to={pageDiffHref(audit.auditId, url)}>
                    Compare with the previous crawl
                  </Link>
                </span>
              ) : (
                <Muted>{html.message && plainMessage(html.message)}</Muted>
              )}
            </Fact>
          </tbody>
        </table>
      </div>
    </Section>
  );
}

function Issues({ detail }: { detail: PageDetailDto }) {
  const { issues, passed, ruleMetadata, audit } = detail;
  const of = (status: string) => issues.filter((issue) => issue.status === status);
  const found = [...of('fail'), ...of('warn')];
  const unmeasured = of('not-measured');
  const cards = (list: typeof issues) => (
    <div className="tbl">
      {list.map((issue) => (
        <RuleCard
          key={issue.ruleId}
          rule={{
            ruleId: issue.ruleId,
            status: issue.status,
            score: issue.status === 'fail' ? 0 : 50,
            weight: issue.weight,
            message: issue.message,
            ...(issue.details && { details: issue.details }),
            ...(issue.advisory && { advisory: true }),
            ...(issue.reason && { reason: issue.reason as NotMeasuredReason }),
          }}
          metadata={ruleMetadata[issue.ruleId]}
          collapsed
          pagesHref={detail.page ? pagesHref(audit.auditId, `issue=${issue.ruleId}`) : undefined}
        />
      ))}
    </div>
  );
  return (
    <Section title="Issues on this page">
      <div className="flex flex-wrap gap-x-5 gap-y-1 mb-3">
        <Status status="fail" word={`${count(of('fail').length)} ${of('fail').length === 1 ? 'fails' : 'fail'}`} />
        <Status status="warn" word={`${count(of('warn').length)} ${of('warn').length === 1 ? 'warning' : 'warnings'}`} />
        {passed && (
          <Status
            status="pass"
            word={`${passed.unknown > 0 ? 'at least ' : ''}${count(passed.count)} ${passed.count === 1 ? 'passes' : 'pass'}`}
          />
        )}
        <Status status="not-measured" word={`${count(unmeasured.length)} not measured`} />
      </div>
      {passed !== null && passed.unknown > 0 && (
        <p className="mb-3 text-[13px] text-[var(--color-text-muted)]">
          {passed.unknown === 1 ? '1 more check' : `${count(passed.unknown)} more checks`} passed on some pages and did not run on others. Passes are stored as a count, so whether this page is among them is not known.
        </p>
      )}
      {found.length === 0 ? (
        <p className="text-[13px] text-[var(--color-text-secondary)]">{detail.page && detail.page.state !== 'audited' ? 'The page gave no answer, so no check could run on it.' : 'No check failed or warned on this page.'}</p>
      ) : (
        cards(found)
      )}
      {unmeasured.length > 0 && (
        <details className="mt-4">
          <summary className="cursor-pointer text-sm font-semibold">
            Not measured <span className="figure">{count(unmeasured.length)}</span>
          </summary>
          <div className="mt-2">{cards(unmeasured)}</div>
        </details>
      )}
    </Section>
  );
}

/** The limit in words: "up to 800 ms", "300 or more" */
export function limitWords({ min, max, under }: PageLimit, unit: PageNumber['unit']): string {
  if (min !== undefined && max !== undefined) return `${metricValue(min, unit)} to ${metricValue(max, unit)}`;
  if (min !== undefined) return `${metricValue(min, unit)} or more`;
  return `${under ? 'under' : 'up to'} ${metricValue(max!, unit)}`;
}

function Numbers({ numbers }: { numbers: PageNumber[] }) {
  const groups = PAGE_FIELD_GROUPS.map((group) => ({ group, rows: numbers.filter((one) => pageField(one.name)?.group === group) })).filter(({ rows }) => rows.length > 0);
  return (
    <Section title="Numbers" note="Every number this audit measured on the page. A limit is the one the check uses unless seomator.toml sets another.">
      <div className="relative overflow-x-auto">
        <table className="tbl text-[13px] min-w-[560px]">
          {groups.map(({ group, rows }, at) => (
            <tbody key={group}>
              <tr>
                <th scope="colgroup" className="bg-[var(--color-bg)]">{group}</th>
                {at === 0 ? (
                  <>
                    <th scope="col" className="num bg-[var(--color-bg)]">Value</th>
                    <th scope="col" className="bg-[var(--color-bg)]">Limit</th>
                  </>
                ) : (
                  <th colSpan={2} className="bg-[var(--color-bg)]" aria-hidden="true" />
                )}
              </tr>
              {rows.map((one) => (
                <tr key={one.name}>
                  <td>{one.label}</td>
                  <td className="num figure">{metricValue(one.value, one.unit)}</td>
                  <td className="w-[45%]">
                    {one.limit && (
                      <span className="flex flex-wrap items-center gap-x-3">
                        <span className="figure text-[var(--color-text-muted)]">{limitWords(one.limit, one.unit)}</span>
                        {one.past && <Status status={one.past} />}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
    </Section>
  );
}

function History({ detail }: { detail: PageDetailDto }) {
  const { history, audit, url } = detail;
  const number = (value: number | null | undefined, unit: PageNumber['unit'] = 'count') => (value === null || value === undefined ? <Muted>–</Muted> : metricValue(value, unit));
  if (history.length < 2) {
    return (
      <Section title="History of this page">
        <p className="text-[13px] text-[var(--color-text-muted)]">This is the only completed audit of the site. Audit it again to see how the page changes.</p>
      </Section>
    );
  }
  return (
    <Section title="History of this page" note={`The site's last ${count(history.length)} completed audits.`}>
      <div className="relative overflow-x-auto">
        <table className="tbl text-[13px] min-w-[860px]">
          <thead>
            <tr>
              <th scope="col">Audit</th>
              <th scope="col" className="num">Status</th>
              <th scope="col">Title</th>
              <th scope="col">Indexability</th>
              <th scope="col" className="num">Words</th>
              <th scope="col" className="num">Response</th>
              <th scope="col" className="num">LCP</th>
              <th scope="col" className="num">Fails</th>
              <th scope="col" className="num">Warnings</th>
              <th scope="col"><span className="sr-only">Compare</span></th>
            </tr>
          </thead>
          <tbody>
            {history.map(({ auditId, startedAt, page, why, html }) => {
              const own = auditId === audit.auditId;
              const status = page && (page.firstStatus || page.statusCode || null);
              return (
                <tr key={auditId} aria-current={own ? 'true' : undefined} className={own ? 'bg-[var(--color-bg-hover)]' : undefined}>
                  <td className="whitespace-nowrap">
                    {own || !page ? formatDate(startedAt) : <Link className="underline underline-offset-[3px]" to={pageHref(auditId, url)}>{formatDate(startedAt)}</Link>}
                    {own && <div className="text-[var(--color-text-secondary)]">this audit</div>}
                  </td>
                  {page ? (
                    <>
                      <td className="num figure" style={status !== null && status >= 400 ? { color: 'var(--color-fail)' } : undefined}>{status ?? <Muted>no answer</Muted>}</td>
                      <td className="min-w-[180px] [overflow-wrap:anywhere]">{page.title || <Muted>none</Muted>}</td>
                      <td>{page.firstStatus !== page.statusCode && page.statusCode ? 'Redirect' : named('indexability', page.indexability)}</td>
                      <td className="num figure">{number(page.wordCount)}</td>
                      <td className="num figure">{number(page.responseMs, 'ms')}</td>
                      <td className="num figure">{number(page.lcpMs, 'ms')}</td>
                      <td className="num figure">{count(page.failCount)}</td>
                      <td className="num figure">{count(page.warnCount)}</td>
                    </>
                  ) : (
                    <td colSpan={8}><Muted>{why}</Muted></td>
                  )}
                  <td className="whitespace-nowrap">
                    {!own && html && detail.html.source && (
                      <Link className="underline underline-offset-[3px]" to={pageDiffHref(audit.auditId, url, auditId)}>
                        Compare
                      </Link>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Section>
  );
}
