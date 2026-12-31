/** Overview: how the page stands, what to fix first, how it got here and what changed on it. Every fact stored about it is one press away. */

import type { ReactNode } from 'react';
import { formatDate, safeHref } from '../../lib/format.js';
import { nameOfFinding } from '../../lib/fixes.js';
import { htmlGone } from '../../lib/page-html.js';
import type { PageRead } from '../../lib/usePageRead.js';
import { StatusShape, type StatusKind } from '../Status.js';
import { ClosedRow, ClosedRows } from '../charts/index.js';
import { UrlWords } from '../UrlText.js';
import { measuredSentence } from '../compare/Measured.js';
import { FactValue, count, metricValue } from '../compare/words.js';
import { ISSUE_CHANGES, OTHER_ADDRESSES, addressesDiffer, issueChangeLabel, ownIssues, type PageComparison } from '../../../src/storage/audits-db/crawl-diff-model.js';
import type { PageDetailDto, PageHistoryRow } from '../../../electron/shared/ipc-types.js';
import type { AuditPair } from './Changes.js';
import { changeCount, onlyOnce, tally } from './Changes.js';
import { linksFrom, listedLinks, type LinkTotals } from './Links.js';
import { groupIssues } from './Issues.js';
import { atCheck } from '../../lib/panel-address.js';
import type { Panel } from './usePanel.js';
import { KIND_LABELS } from '../../lib/duplicates.js';
import { PageDuplicates, usePageDuplicates } from '../site-views/PageDuplicates.js';
import { OverviewCharts } from './OverviewCharts.js';
import './panel.css';
import { Block, Muted, PlusAdvisory, SectionLink, Sentence, TableBox, named, nothingFound } from './parts.js';
import { Link } from 'react-router-dom';

/** Fixes named here; the sections have them all */
const FEW = 5;

export function Overview({
  detail,
  panel,
  comparison,
  pair,
  linksIn,
  linksStored,
}: {
  detail: PageDetailDto;
  panel: Panel;
  comparison: PageRead<PageComparison>;
  pair: AuditPair | null;
  /** Links to the page, when the audit has its links */
  linksIn: LinkTotals | null;
  linksStored: boolean | undefined;
}) {
  const { page, notice, issues, ruleMetadata, history } = detail;
  const { fails, warns, advisory } = groupIssues(issues);
  // The page list counts advisory results in the same two numbers, so the rest of them is said here
  const more = (status: 'fail' | 'warn') => advisory.filter((issue) => issue.status === status).length;
  const earlier = pair && pair.other === pair.before ? history.find(({ auditId }) => auditId === pair.other)?.page ?? null : null;
  // Fewer findings on an address that started to redirect is no progress: they are not of the same thing
  const before = earlier && page && (earlier.state === 'redirect') === (page.state === 'redirect') ? earlier : null;
  // Fewer of them is no progress where only the measurement moved them
  const measured = (status: 'fail' | 'warn') => {
    const moved = (comparison.data?.issues ?? []).filter((issue) => !issue.advisory && (issue.before === status) !== (issue.after === status));
    return moved.length > 0 && moved.every(({ sameHtml }) => sameHtml);
  };
  const first = [...fails, ...warns].slice(0, FEW);
  return (
    <>
      {notice && <div className="mb-5"><Sentence>{notice}</Sentence></div>}
      {page?.state === 'redirect' && (
        <div className="mb-5">
          <Sentence><OnlyRedirect page={page} panel={panel} /></Sentence>
        </div>
      )}
      <dl className="panel-cells">
        <Cell label="Fails" shape={fails.length > 0 ? 'fail' : undefined} value={count(fails.length)} delta={before && fails.length - (before.failCount - before.advisoryFails)} advisory={more('fail')} measured={measured('fail')} />
        <Cell label="Warnings" shape={warns.length > 0 ? 'warn' : undefined} value={count(warns.length)} delta={before && warns.length - (before.warnCount - before.advisoryWarns)} advisory={more('warn')} measured={measured('warn')} />
        {linksStored === false && page?.inlinks != null ? (
          <Cell label="Pages linking in" value={count(page.inlinks)} />
        ) : (
          <Cell label="Links in" value={linksIn ? count(linksIn.links) : null} waiting={linksStored === undefined} note={linksIn && [linksIn.links > 0 && `from ${count(linksIn.pages)} ${linksIn.pages === 1 ? 'page' : 'pages'}`, listedLinks(linksIn) > linksIn.links && `+${count(listedLinks(linksIn) - linksIn.links)} canonical or redirect`].filter(Boolean).join(' ')} />
        )}
        {page?.lcpMs != null ? <Cell label="Main content appears" value={metricValue(page.lcpMs, 'ms')} delta={before?.lcpMs != null ? page.lcpMs - before.lcpMs : null} unit="ms" /> : <Cell label="Response time" value={page?.responseMs != null ? metricValue(page.responseMs, 'ms') : null} />}
      </dl>
      <Block title="Fix first on this page" aside={fails.length + warns.length > FEW && <SectionLink panel={panel} change={{ section: 'issues' }}>All {count(fails.length + warns.length)} issues</SectionLink>}>
        {first.length === 0 ? (
          <Sentence>{nothingFound(page?.state ?? null)}</Sentence>
        ) : (
          <TableBox label="Fix first on this page">
            <table className="tbl text-[13px]">
              <tbody>
                {first.map((issue) => {
                  const name = ruleMetadata[issue.ruleId]?.name ?? issue.ruleName;
                  return (
                    <tr key={issue.ruleId}>
                      <td className="panel-first w-[34px] pr-0! align-top">
                        <span className="flex h-5 items-center"><StatusShape status={issue.status} /></span>
                        <span className="sr-only">{issue.status === 'fail' ? 'Fails' : 'Warning'}</span>
                      </td>
                      <td className="[overflow-wrap:anywhere]">
                        <SectionLink panel={panel} title={name} change={{ section: 'issues', ...atCheck(panel.params, issue.ruleId) }} className="font-medium underline-offset-[3px] hover:underline">
                          {nameOfFinding(issue, { ...ruleMetadata[issue.ruleId], name })}
                        </SectionLink>
                        <div className="mt-0.5 line-clamp-2 text-[var(--color-text-secondary)]">{issue.message}</div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableBox>
        )}
      </Block>
      <OverviewCharts detail={detail} panel={panel} linksIn={linksStored ? linksIn : null} />
      {pair && <Changed panel={panel} comparison={comparison} pair={pair} history={history} source={detail.html.source} />}
      {page && (
        <ClosedRows>
          <ClosedRow id="page-facts" title="The page" answer={factsAnswer(page)} stays>
            <Facts detail={detail} panel={panel} linksStored={linksStored} linksIn={linksIn} />
          </ClosedRow>
          {page.state === 'audited' && <Duplicates auditId={detail.audit.auditId} url={detail.url} />}
        </ClosedRows>
      )}
    </>
  );
}

const OnlyRedirect = ({ page: { finalUrl }, panel }: { page: NonNullable<PageDetailDto['page']>; panel: Panel }) => (
  <>Only the redirect was checked here; the page it ends at has the rest.{finalUrl && <> <Link {...panel.to(finalUrl)} className="underline underline-offset-[3px]">Open that page</Link></>}</>
);

/** Status, what search does with it and its canonical: what is most often looked up of a page */
function factsAnswer(page: NonNullable<PageDetailDto['page']>): string {
  const redirected = page.redirects > 0 && (page.state === 'audited' || page.state === 'redirect');
  return [
    page.firstStatus ? String(page.firstStatus) : page.state === 'audited' ? 'no answer' : named('state', page.state),
    redirected ? 'redirects' : named('indexability', page.indexability).toLowerCase(),
    'title, canonical, robots.txt, sitemap and links',
  ].join(' · ');
}

/** Read before it is opened, for its sentence */
function Duplicates({ auditId, url }: { auditId: string; url: string }) {
  const { data, error } = usePageDuplicates(auditId, url);
  const groups = data?.groups ?? [];
  const answer = error
    ? 'could not be read'
    : !data
      ? '…'
      : groups.length > 0
        ? groups.map((group) => `${KIND_LABELS[group.kind]} as ${count(group.size - 1)} other ${group.size === 2 ? 'page' : 'pages'}`).join(', ')
        : data.stored
          ? `no other page is a duplicate of it${data.kinds.some(({ unavailable }) => unavailable !== null) ? ', as far as is known' : ''}`
          : 'not known';
  return (
    <ClosedRow id="page-duplicates" title="Duplicates of this page" answer={answer}>
      <PageDuplicates auditId={auditId} url={url} />
    </ClosedRow>
  );
}

function Cell({ label, shape, value, delta, unit = 'count', advisory = 0, note, waiting = false, measured = false }: { /** Only the measurement moved it, so the change has no colour */ measured?: boolean; label: string; /** Before the name, when there is something wrong to count */ shape?: StatusKind; value: string | null; /** Beside the number */ note?: string | false | null; /** Still being read */ waiting?: boolean; /** Since the audit compared with; null when that is not known */ delta?: number | null; unit?: 'count' | 'ms'; /** Results of checks that are never scored */ advisory?: number }) {
  return (
    <div>
      <dt className="label">{shape && <StatusShape status={shape} />}{label}</dt>
      <dd className="figure text-xl leading-[30px]">
        {value ?? <span className="font-sans text-[13px] text-[var(--color-text-muted)]">{waiting ? '…' : 'not known'}</span>}{' '}
        {note && <small className="font-sans text-xs text-[var(--color-text-muted)]">{note}</small>}
        {delta != null &&
          (delta === 0 ? (
            <small className="text-xs text-[var(--color-text-muted)]">same</small>
          ) : (
            <small className="text-xs" style={{ color: measured ? 'var(--color-text-muted)' : delta < 0 ? 'var(--color-pass)' : 'var(--color-fail)' }} title={measured ? 'Only measured differently: the HTML is the same in both audits' : undefined}>
              <span aria-hidden="true">{delta < 0 ? '▼' : '▲'}</span>
              {unit === 'ms' ? metricValue(Math.abs(delta), 'ms') : count(Math.abs(delta))}
              <span className="sr-only">{unit === 'ms' ? (delta < 0 ? ' sooner' : ' later') : delta < 0 ? ' fewer' : ' more'} than in the audit compared with{measured && ', only measured differently'}</span>
            </small>
          ))}
        <PlusAdvisory n={advisory} />
      </dd>
    </div>
  );
}

const andList = (words: readonly string[]): string => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`);

/** What changed, in a sentence; every value before and after is in Changes */
function Changed({ panel, comparison, pair, history, source }: { panel: Panel; comparison: PageRead<PageComparison>; pair: AuditPair; history: readonly PageHistoryRow[]; source: boolean }) {
  const { data, error } = comparison;
  if (error || data === null) return null;
  const since = pair.dates.before && pair.other === pair.before ? `Changed since ${formatDate(pair.dates.before, [pair.dates.after])}` : 'Changed between the two audits';
  if (data === undefined) {
    return (
      <Block title={since}>
        <p className="late text-[13px] text-[var(--color-text-muted)]">Comparing…</p>
      </Block>
    );
  }
  const once = onlyOnce(data, pair, history);
  if (once) {
    return (
      <Block title={once.title} aside={source && <SectionLink panel={panel} change={{ section: 'source', against: 'none' }}>See its source</SectionLink>}>
        <Sentence>{once.text}</Sentence>
      </Block>
    );
  }
  const total = changeCount(data);
  const bothStored = source && Boolean(history.find(({ auditId }) => auditId === pair.other)?.html);
  const own = ownIssues(data.issues);
  const issues = [
    ...ISSUE_CHANGES.filter(({ change }) => change !== 'stayed').map(({ change }) => [issueChangeLabel(change, data), own.filter((issue) => issue.change === change)] as const),
    [OTHER_ADDRESSES, own.filter((issue) => issue.change === 'stayed' && addressesDiffer(issue))] as const,
  ].filter(([, list]) => list.length > 0);
  const facts = data.facts.filter((fact) => fact.state === 'changed');
  // Two numbers are read at a glance; two titles are not
  const measured = facts.filter(({ before, after }) => typeof before === 'number' && typeof after === 'number');
  const worded = facts.filter((fact) => !measured.includes(fact));
  const moved = data.metrics.filter((metric) => metric.state === 'changed').length;
  const said = measuredSentence(data);
  // What is not known is said last, after why it is not
  const known = said !== null && data.html === 'same';
  const reading = worded.every(({ sameHtml }) => sameHtml);
  return (
    <Block title={since} aside={total > 0 && <SectionLink panel={panel} change={{ section: 'changes' }}>{total === 1 ? 'The change' : `All ${count(total)} changes`}</SectionLink>}>
      {total === 0 ? (
        <Sentence>{data.facts.length > 0 ? 'Nothing on the page changed.' : 'One of these audits stored nothing about its pages, and no issue of this one came or went.'}</Sentence>
      ) : (
        <Sentence>
          {known && `${said} `}
          {worded.length > 0 && `${andList(worded.map(({ label }, i) => (i === 0 || /^[A-Z][A-Z\d]/.test(label) ? label : label.charAt(0).toLowerCase() + label.slice(1))))} ${reading ? 'read differently' : 'changed'}. `}
          {measured.map((fact) => (
            <span key={fact.fact}>
              {fact.label} <FactValue fact={fact} side="before" /> → <FactValue fact={fact} side="after" />.{' '}
            </span>
          ))}
          {issues.length > 0 && `Issues: ${issues.map(([label, list]) => `${label.charAt(0).toLowerCase()}${label.slice(1)} ${tally(list)}`).join(', ')}. `}
          {moved > 0 && `${count(moved)} ${moved === 1 ? 'number' : 'numbers'} moved. `}
          {data.contentEdited ? (data.html === 'same' ? 'The text was read differently, not edited. ' : 'The text was edited. ') : data.contentEdited === false ? 'The main content is the same. ' : ''}
          {bothStored ? <SectionLink panel={panel} change={{ section: 'source', against: pair.other }}>See it side by side</SectionLink> : <Muted>The HTML of both audits is not stored, so the text cannot be set side by side.</Muted>}
          {said && !known && <Muted> {said}</Muted>}
        </Sentence>
      )}
    </Block>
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

const Outside = ({ url }: { url: string }) => (
  <a href={safeHref(url)} target="_blank" rel="noreferrer" className="font-mono underline-offset-[3px] hover:underline">
    <UrlWords url={url} />
  </a>
);

export function Facts({ detail, panel, linksStored, linksIn }: { detail: PageDetailDto; panel: Panel; linksIn: LinkTotals | null; /** Undefined while it is not known */ linksStored: boolean | undefined }) {
  const { url, html, linkScore, robots, sitemap } = detail;
  const page = detail.page!;
  const redirected = page.redirects > 0;
  const read = page.state === 'audited';
  const written = (value: string | null) => (value ? value : read ? <Muted>none</Muted> : <Muted>{page.state === 'redirect' ? 'none of its own: it redirects' : 'not read'}</Muted>);
  const links = (value: number | null, one: string, many: string) => (value === null ? null : `${count(value)} ${value === 1 ? one : many}`);
  const inlinks = linksIn && linksIn.links > 0 ? linksFrom(linksIn) : links(page.inlinks, 'page of the site links here', 'pages of the site link here');
  const outlinks = [
    links(page.outlinks, 'page of the site', 'pages of the site'),
    links(page.externalLinks, 'link to another site', 'links to other sites'),
  ].filter(Boolean);
  return (
    <TableBox label="The page">
        <table className="tbl text-[13px]">
          <tbody>
            <Fact label="Status">
              {page.state !== 'audited' && page.state !== 'redirect' && <>{named('state', page.state)}{page.error && `: ${page.error}`}. </>}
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
                {(read || page.redirects > 1) && (
                  <Muted>
                    {[read && 'Everything below is of the page it ends at.', page.redirects > 1 && 'The addresses in between are not stored.'].filter(Boolean).join(' ')}
                  </Muted>
                )}
                {page.state === 'redirect' && (
                  <> <OnlyRedirect page={page} panel={panel} /></>
                )}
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
              {linksStored && Boolean(page.inlinks) && <> <SectionLink panel={panel} change={{ section: 'links-in' }}>See which</SectionLink></>}
              {linksStored === false && Boolean(page.inlinks) && <Muted> Which ones is not stored.</Muted>}
            </Fact>
            <Fact label="Links from it">
              {outlinks.length > 0 ? `${outlinks.join(', ')}.` : <Muted>{page.state === 'redirect' ? 'none of its own: it redirects' : 'not known'}</Muted>}
              {linksStored && outlinks.length > 0 && <> <SectionLink panel={panel} change={{ section: 'links-out' }}>See them</SectionLink></>}
            </Fact>
            <Fact label="Language and kind">
              {[page.lang, page.pageKind, page.contentType].filter(Boolean).join(' · ') || <Muted>{page.state === 'redirect' ? 'none of its own: it redirects' : 'not known'}</Muted>}
            </Fact>
            <Fact label="Browser render">{page.render ? named('render_state', page.render) : <Muted>not stored</Muted>}</Fact>
            <Fact label="Stored HTML">
              {html.source ? (
                <span className="flex flex-wrap gap-x-4 gap-y-1.5">
                  <SectionLink panel={panel} change={{ section: 'source', source: 'html', against: 'none', document: null }}>View stored HTML</SectionLink>
                  {html.rendered && <SectionLink panel={panel} change={{ section: 'source', source: 'rendered', against: 'none', document: null }}>View the rendered page</SectionLink>}
                  <SectionLink panel={panel} change={{ section: 'source', against: null, document: null }}>Compare with the previous crawl</SectionLink>
                </span>
              ) : (
                <Muted>{htmlGone(html)}</Muted>
              )}
            </Fact>
          </tbody>
        </table>
    </TableBox>
  );
}
