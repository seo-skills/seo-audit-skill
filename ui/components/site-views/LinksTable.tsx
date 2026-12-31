/** The three tables of an audit's links: a row per link, per linked URL, per text */

import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { linksHref, type LinksAddress } from '../../lib/site-view-links.js';
import { LINK_FILTERS, plural } from '../../lib/all-links.js';
import type { AllLinksQuery, AnchorNumbers, AnchorSummary, LinkRow, TargetSummary } from '../../../src/storage/audits-db/links-model.js';
import type { AllLinksDto } from '../../../electron/shared/ipc-types.js';
import { UrlList, UrlWords } from '../UrlText.js';
import { count } from '../compare/words.js';
import { Outcome, TYPE_WORDS, WHERE_WORDS, noText, relWords } from '../page-panel/Links.js';
import { Muted, PageAddress } from '../page-panel/parts.js';
import { usePanel, type Panel } from '../page-panel/usePanel.js';
import { SortHead } from './SortHead.js';

export const LINKS_TABLE = 'all-links';

/** The links a number counts: the same filters, and what the row stands for in place of the search that found it */
type Lead = (more: LinksAddress) => string;

export function LinksTable({ auditId, answer, query, domain, first, onSort, busy = false }: { auditId: string; answer: AllLinksDto; query: AllLinksQuery; domain: string; /** The start of the list is on the screen */ first: boolean; onSort: (column: string) => void; busy?: boolean }) {
  const panel = usePanel();
  const lead: Lead = (more) => {
    const { search: _found, ...filters } = Object.fromEntries(LINK_FILTERS.flatMap((name) => (query[name] === undefined ? [] : [[name, query[name] === true ? '1' : String(query[name])]])));
    return linksHref(auditId, { ...filters, ...more });
  };
  const sort = query.sort ?? (answer.list === 'links' ? 'position' : '-links');
  const head = (name: string, label: string, more: { number?: boolean; title?: string } = {}) => (
    <SortHead name={name} sort={sort} onSort={onSort} {...more}>
      {label}
    </SortHead>
  );
  const urls =
    answer.list === 'links'
      ? answer.rows.flatMap(({ source, target }) => [source.url, target.url])
      : answer.list === 'targets'
        ? answer.rows.map(({ target }) => target.url)
        : answer.rows.flatMap(({ onlyTarget }) => onlyTarget?.url ?? []);
  return (
    <UrlList id={LINKS_TABLE} className="table-sticky links-box scroll-mt-[calc(var(--header-height)+16px)]" aria-busy={busy} urls={urls} withHost={domain}>
      {answer.list === 'links' ? (
        <table className="tbl tbl-links tbl-all-links text-[13px]">
          <colgroup>
            <col style={{ width: '25%' }} />
            <col style={{ width: '27%' }} />
            <col />
            <col style={{ width: 116 }} />
            <col style={{ width: 100 }} />
            <col style={{ width: 92 }} />
            <col style={{ width: 84 }} />
          </colgroup>
          <thead>
            <tr>
              {head('source', 'On page')}
              {head('url', 'Leads to')}
              {head('anchor', 'Anchor text')}
              {head('status', 'Status', { title: 'What the linked URL answered' })}
              <th scope="col">Where</th>
              <th scope="col">Rel</th>
              {head('type', 'Kind')}
            </tr>
          </thead>
          <tbody>
            {answer.rows.map((row, i) => (
              <LinkLine key={`${i}`} row={row} panel={panel} />
            ))}
          </tbody>
        </table>
      ) : answer.list === 'targets' ? (
        <table className="tbl tbl-links tbl-counted text-[13px]">
          <colgroup>
            <col />
            <col style={{ width: 150 }} />
            <col style={{ width: 100 }} />
            <col style={{ width: 100 }} />
            <col style={{ width: 110 }} />
            <col style={{ width: 100 }} />
          </colgroup>
          <thead>
            <tr>
              {head('url', 'Linked URL')}
              {head('status', 'Status')}
              {head('links', 'Links', { number: true })}
              {head('pages', 'Pages', { number: true, title: 'Pages the links are on, each once' })}
              {head('nofollow', 'Nofollow', { number: true })}
              {head('anchors', 'Texts', { number: true, title: 'Different anchor texts' })}
            </tr>
          </thead>
          <tbody>
            {answer.rows.map((row) => (
              <TargetLine key={row.target.url} row={row} panel={panel} lead={lead} />
            ))}
          </tbody>
        </table>
      ) : (
        <table className="tbl tbl-links tbl-counted text-[13px]">
          <colgroup>
            <col />
            <col style={{ width: '38%' }} />
            <col style={{ width: 100 }} />
            <col style={{ width: 100 }} />
            <col style={{ width: 100 }} />
          </colgroup>
          <thead>
            <tr>
              {head('anchor', 'Anchor text')}
              <th scope="col">Leads to</th>
              {head('links', 'Links', { number: true })}
              {head('pages', 'Pages', { number: true, title: 'Pages the links are on, each once' })}
              {head('targets', 'URLs', { number: true, title: 'Different URLs the links lead to' })}
            </tr>
          </thead>
          <tbody>
            {first && answer.withoutAnchor.links > 0 && !query.search && !query.anchor && <NoTextLine numbers={answer.withoutAnchor} lead={lead} />}
            {answer.rows.map((row) => (
              <AnchorLine key={row.anchor} row={row} panel={panel} lead={lead} />
            ))}
          </tbody>
        </table>
      )}
    </UrlList>
  );
}

const RedirectsTo = ({ url }: { url: string | null }) => url && <div className="mt-0.5 text-xs text-[var(--color-text-secondary)] [overflow-wrap:anywhere]">redirects to <UrlWords url={url} /></div>;

function LinkLine({ row, panel }: { row: LinkRow; panel: Panel }) {
  const { source, target, anchor, type } = row;
  const plain = type === 'canonical' || type === 'redirect';
  return (
    <tr>
      <td data-label="On">
        <div>
          <PageAddress url={source.url} page={source.url} panel={panel} />
        </div>
      </td>
      <td data-label="To">
        <div>
          <PageAddress url={target.url} page={target.page} panel={panel} />
          <RedirectsTo url={target.redirectsTo} />
        </div>
      </td>
      <td data-label="Text" className="[overflow-wrap:anywhere]">
        <div>{anchor ? <span className="line-clamp-3" title={anchor.length > 60 ? anchor : undefined}>{anchor}</span> : <Muted>{noText(type)}</Muted>}</div>
      </td>
      <td className="[overflow-wrap:anywhere]">
        <Outcome target={target} />
      </td>
      <td className="text-[var(--color-text-secondary)]">{plain ? '–' : WHERE_WORDS[row.placement]}</td>
      <td className="text-[var(--color-text-secondary)]">{plain ? '–' : relWords(row) || 'followed'}</td>
      <td className="text-[var(--color-text-secondary)]">{TYPE_WORDS[type]}</td>
    </tr>
  );
}

/** A number that opens what it counts; a zero opens nothing */
const Counted = ({ n, to, label, word }: { n: number; to: string; label: string; /** What it counts, said where the columns have no heads */ word: string }) => (
  <td className="num figure" data-word={word}>
    {n === 0 ? (
      <Muted>0</Muted>
    ) : (
      <Link to={to} aria-label={label} className="underline underline-offset-[3px]">
        {count(n)}
      </Link>
    )}
  </td>
);

function TargetLine({ row: { target, links, pages, nofollow, anchors }, panel, lead }: { row: TargetSummary; panel: Panel; lead: Lead }) {
  return (
    <tr>
      <td data-cell="wide">
        <PageAddress url={target.url} page={target.page} panel={panel} />
        <RedirectsTo url={target.redirectsTo} />
      </td>
      <td className="[overflow-wrap:anywhere]">
        <Outcome target={target} />
      </td>
      <Counted n={links} to={lead({ target: target.url })} label={`${plural(links, 'link')} to it`} word={links === 1 ? 'link' : 'links'} />
      <td className="num figure" data-word={pages === 1 ? 'page' : 'pages'}>{count(pages)}</td>
      <Counted n={nofollow} to={lead({ target: target.url, rel: 'nofollow' })} label={`${plural(nofollow, 'nofollow link')} to it`} word="nofollow" />
      <Counted n={anchors} to={lead({ list: 'anchors', target: target.url })} label={`${plural(anchors, 'text')} of its links`} word={anchors === 1 ? 'text' : 'texts'} />
    </tr>
  );
}

function AnchorNumbersCells({ numbers: { links, pages, targets }, lead, of }: { numbers: AnchorNumbers; lead: Lead; of: LinksAddress }) {
  return (
    <>
      <Counted n={links} to={lead(of)} label={plural(links, 'link')} word={links === 1 ? 'link' : 'links'} />
      <td className="num figure" data-word={pages === 1 ? 'page' : 'pages'}>{count(pages)}</td>
      <Counted n={targets} to={lead({ list: 'targets', ...of })} label={`${plural(targets, 'URL')} they lead to`} word={targets === 1 ? 'URL' : 'URLs'} />
    </>
  );
}

/** `spare`: says no more than the number of URLs, so it goes where a row is a block */
const Leads = ({ spare, children }: { spare: boolean; children: ReactNode }) => <td data-cell="wide" data-spare={spare || undefined}>{children}</td>;

function AnchorLine({ row, panel, lead }: { row: AnchorSummary; panel: Panel; lead: Lead }) {
  return (
    <tr>
      <td data-cell="wide" className="[overflow-wrap:anywhere]">
        <span className="line-clamp-3" title={row.anchor.length > 60 ? row.anchor : undefined}>{row.anchor}</span>
        {row.images > 0 && <span className="text-xs text-[var(--color-text-muted)]">{row.images === row.links ? 'image alt text' : `alt text on ${count(row.images)} of them`}</span>}
      </td>
      <Leads spare={row.onlyTarget === null}>{row.onlyTarget ? <PageAddress url={row.onlyTarget.url} page={row.onlyTarget.page} panel={panel} /> : <Muted>{count(row.targets)} different URLs</Muted>}</Leads>
      <AnchorNumbersCells numbers={row} lead={lead} of={{ anchor: row.anchor }} />
    </tr>
  );
}

function NoTextLine({ numbers, lead }: { numbers: AnchorNumbers; lead: Lead }) {
  return (
    <tr>
      <td data-cell="wide">
        <Muted>no text, nor alt text on an image</Muted>
      </td>
      <Leads spare>
        <Muted>{plural(numbers.targets, 'URL')}</Muted>
      </Leads>
      <AnchorNumbersCells numbers={numbers} lead={lead} of={{ withoutAnchor: '1' }} />
    </tr>
  );
}
