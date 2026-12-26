/**
 * One page's text or HTML in two audits, side by side.
 *
 * Text comes first: it is what a reader and a search engine see. What a build
 * changes on every deploy is left out and counted, and can be shown. A side
 * whose HTML is not stored is said in words, never drawn as an empty page.
 */

import { Fragment, useState } from 'react';
import { Link } from 'react-router-dom';
import { getReads } from '../../lib/api-client.js';
import { useAsync } from '../../lib/hooks.js';
import { useAddress } from '../../lib/useAddress.js';
import { formatDate } from '../../lib/format.js';
import { pageHtmlHref } from '../../lib/page-links.js';
import { Menu } from '../Menu.js';
import { Segmented } from '../Segmented.js';
import { count } from '../compare/words.js';
import type { DiffCell, DiffRow, NoiseKind, PageDiff, PageVersion, StoredPageDiff } from '../../../electron/shared/ipc-types.js';

/** Rows drawn at first, and by each "Show more" */
const FIRST_ROWS = 1000;
/** Unchanged lines opened by one press */
const GAP_ROWS = 500;

const NOISE: Record<NoiseKind, string> = {
  formatting: 'spacing and order of attributes',
  'asset-hash': 'hashed file names',
  'build-id': 'build ids',
  nonce: 'nonces',
  token: 'tokens and request ids',
  'cache-buster': 'cache busters',
  timestamp: 'timestamps',
  'generated-name': 'generated names',
};

export function PageDiffView({
  url,
  auditId,
  against,
  onAgainst,
}: {
  url: string;
  auditId: string;
  /** Default: the last crawl before this one that has the page's HTML */
  against?: string;
  /** Another stored version was chosen; `newer` when it is from after this audit */
  onAgainst: (version: PageVersion, newer: boolean) => void;
}) {
  const [params, setParams] = useAddress();
  const view = params.get('view') === 'html' ? 'html' : 'text';
  const raw = params.get('raw') === '1';
  const document = params.get('document') === 'rendered' ? 'rendered' : 'source';
  const [maxRows, setMaxRows] = useState(FIRST_ROWS);

  const read = useAsync(async () => {
    const reads = getReads();
    const status = await reads.getHtmlStatus({ auditId, url, document });
    const versions = status?.versions ?? [];
    const startedAt = (id: string | undefined) => versions.find((version) => version.auditId === id)?.startedAt ?? '';
    // "Before" is always the older of the two, whichever one was opened
    const [newer, older] = against && startedAt(against) > startedAt(auditId) && startedAt(auditId) ? [against, auditId] : [auditId, against];
    const answer = await reads.diffPage({ auditId: newer, url, view, raw, document, maxRows, ...(older && { against: older }) });
    return { status, versions, answer };
  }, [auditId, against, url, view, raw, document, maxRows]);

  if (read.error) {
    return (
      <p role="alert" className="text-[13px]" style={{ color: 'var(--color-fail)' }}>
        The two versions could not be compared: {read.error}{' '}
        <button type="button" className="underline underline-offset-[3px]" onClick={read.reload}>
          Try again
        </button>
      </p>
    );
  }
  if (!read.data) return <p className="text-[13px] text-[var(--color-text-muted)]">Comparing the two versions…</p>;

  const { status, versions, answer } = read.data;
  if (!answer) return <p className="text-[13px] text-[var(--color-text-muted)]">One of these audits is no longer stored.</p>;
  const compared = answer.after.auditId === auditId ? answer.before?.auditId : answer.after.auditId;
  const own = versions.find((version) => version.auditId === auditId);
  const others = versions.filter((version) => version.auditId !== auditId);

  return (
    <div aria-busy={read.loading}>
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <Segmented
          label="What to compare"
          value={view}
          options={[
            { value: 'text', label: 'Text' },
            { value: 'html', label: 'HTML source' },
          ]}
          onChange={(next) => setParams({ view: next === 'text' ? null : next })}
        />
        {(document === 'rendered' || (status?.renderedPages ?? 0) > 0) && (
          <Segmented
            label="Which document"
            value={document}
            options={[
              { value: 'source', label: 'As served', title: 'The HTML the server sent' },
              { value: 'rendered', label: 'Rendered', title: 'The page after a browser ran its scripts' },
            ]}
            onChange={(next) => setParams({ document: next === 'source' ? null : next })}
          />
        )}
        {others.length > 0 && (
          <Menu
            label="Compare with another stored version"
            align="left"
            button={
              <>
                Compare with
                <Caret />
              </>
            }
            items={others.map((version) => ({
              id: version.auditId,
              label: formatDate(version.startedAt),
              hint: version.hash === own?.hash ? 'same file' : version.auditId,
              checked: version.auditId === compared,
              onSelect: () => onAgainst(version, version.startedAt > (own?.startedAt ?? '')),
            }))}
          />
        )}
      </div>
      <DiffAnswer
        url={url}
        answer={answer}
        onRaw={(on) => setParams({ raw: on ? '1' : null })}
        onMore={() => setMaxRows((rows) => rows * 3)}
        more={read.loading}
      />
    </div>
  );
}

export function DiffAnswer({
  url,
  answer,
  onRaw,
  onMore,
  more = false,
}: {
  url: string;
  answer: StoredPageDiff;
  onRaw: (on: boolean) => void;
  onMore: () => void;
  /** More rows are being read */
  more?: boolean;
}) {
  const { diff, before, after } = answer;
  if (!diff) {
    const stored = [after, before].filter((side) => side?.url);
    return (
      <div className="text-[13px] space-y-2">
        <p>{answer.unavailable}</p>
        {stored.map((side) => (
          <p key={side!.auditId}>
            <Link className="underline underline-offset-[3px]" to={pageHtmlHref(side!.auditId, side!.url!)}>
              View the version of {formatDate(side!.startedAt)}
            </Link>
          </p>
        ))}
      </div>
    );
  }
  return (
    <>
      <DiffSummary diff={diff} onRaw={onRaw} />
      {/* Opened gaps belong to one comparison: another view starts folded */}
      <DiffRows
        key={[before!.auditId, after.auditId, answer.document, diff.view, diff.raw].join()}
        url={url}
        answer={answer}
        diff={diff}
        onMore={onMore}
        more={more}
      />
    </>
  );
}

function DiffSummary({ diff, onRaw }: { diff: PageDiff; onRaw: (on: boolean) => void }) {
  const { summary, noise } = diff;
  const unit = diff.view === 'text' ? 'block of text' : 'line';
  const units = diff.view === 'text' ? 'blocks of text' : 'lines';
  const parts = (
    [
      [summary.changed, 'changed'],
      [summary.added, 'added'],
      [summary.removed, 'removed'],
    ] as const
  ).filter(([n]) => n > 0);
  const kinds = (Object.entries(noise.kinds) as Array<[NoiseKind, number]>).sort((a, b) => b[1] - a[1]);
  const toggle = 'underline underline-offset-[3px]';
  return (
    <div className="mb-3 space-y-1 text-[13px]">
      <p>
        {diff.identical
          ? 'The two files are the same, byte for byte.'
          : parts.length === 0
            ? diff.notice ?? 'Nothing changed.'
            : `${parts.map(([n, word], i) => `${count(n)}${i === 0 ? ` ${n === 1 ? unit : units}` : ''} ${word}`).join(', ')}. ${count(summary.unchanged)} the same.`}
      </p>
      {noise.hidden > 0 && (
        <p className="text-[var(--color-text-secondary)]">
          {count(noise.hidden)} {noise.hidden === 1 ? 'difference' : 'differences'} hidden as build noise:{' '}
          {kinds.map(([kind, n]) => `${NOISE[kind]} ${count(n)}`).join(', ')}.{' '}
          <button type="button" className={toggle} onClick={() => onRaw(true)}>
            Show everything
          </button>
        </p>
      )}
      {diff.raw && (
        <p className="text-[var(--color-text-secondary)]">
          Every difference is shown, also what a build changes by itself.{' '}
          <button type="button" className={toggle} onClick={() => onRaw(false)}>
            Hide build noise
          </button>
        </p>
      )}
      {parts.length > 0 && diff.granularity === 'block' && <p className="text-[var(--color-text-secondary)]">{diff.notice}</p>}
    </div>
  );
}

function DiffRows({ url, answer, diff, onMore, more }: { url: string; answer: StoredPageDiff; diff: PageDiff; onMore: () => void; more: boolean }) {
  const { before, after } = answer;
  /** Unchanged lines opened so far, by where their gap starts */
  const [opened, setOpened] = useState<Record<number, DiffRow[]>>({});
  const [reading, setReading] = useState<number | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  const open = async (start: number, size: number) => {
    const have = opened[start] ?? [];
    setReading(start);
    setFailed(null);
    try {
      const next = await getReads().diffPage({
        url,
        auditId: after.auditId,
        against: before!.auditId,
        document: answer.document,
        view: diff.view,
        raw: diff.raw,
        range: { from: start + have.length, count: Math.min(GAP_ROWS, size - have.length) },
      });
      const rows = next?.diff?.hunks[0]?.rows ?? [];
      setOpened((old) => ({ ...old, [start]: [...have, ...rows] }));
    } catch (cause) {
      setFailed(cause instanceof Error ? cause.message : 'The lines could not be read.');
    } finally {
      setReading(null);
    }
  };

  const gap = (start: number, size: number) => {
    if (size <= 0) return null;
    const rows = opened[start] ?? [];
    const left = size - rows.length;
    const unit = diff.view === 'text' ? (left === 1 ? 'block of text' : 'blocks of text') : left === 1 ? 'line' : 'lines';
    return (
      <>
        <Rows rows={rows} view={diff.view} />
        {left > 0 && (
          <div role="row" className="diff-gap">
            <div role="cell" aria-colspan={2}>
            <button type="button" className="btn btn-ghost h-7 text-[13px]" disabled={reading !== null} onClick={() => void open(start, size)}>
              {reading === start
                ? 'Reading…'
                : left > GAP_ROWS
                  ? `Show ${count(GAP_ROWS)} of ${count(left)} unchanged ${unit}`
                  : `Show ${count(left)} unchanged ${unit}`}
            </button>
            </div>
          </div>
        )}
      </>
    );
  };

  const { summary } = diff;
  const total = summary.added + summary.removed + summary.changed + summary.unchanged;
  return (
    <>
      <div className="diff" role="table" aria-label="The two versions, side by side" data-view={diff.view}>
        <div role="row" className="diff-row diff-head">
          <div role="columnheader" className="diff-title">
            <span className="label">Before</span> <span className="figure">{formatDate(before!.startedAt)}</span>
          </div>
          <div role="columnheader" className="diff-title">
            <span className="label">After</span> <span className="figure">{formatDate(after.startedAt)}</span>
          </div>
        </div>
        {diff.hunks.map((hunk) => (
          <Fragment key={hunk.from}>
            {gap(hunk.from - hunk.skipped, hunk.skipped)}
            <Rows rows={hunk.rows} view={diff.view} />
          </Fragment>
        ))}
        {diff.omittedRows === 0 && gap(total - diff.skippedAfter, diff.skippedAfter)}
      </div>
      {failed && (
        <p role="alert" className="mt-2 text-[13px]" style={{ color: 'var(--color-fail)' }}>
          {failed}
        </p>
      )}
      {diff.omittedRows > 0 && (
        <div className="mt-3 flex items-center gap-3 text-[13px]">
          <span className="figure text-[var(--color-text-muted)]">{count(diff.omittedRows)} more rows</span>
          <button type="button" className="btn" disabled={more} onClick={onMore}>
            {more ? 'Reading…' : 'Show more rows'}
          </button>
        </div>
      )}
    </>
  );
}

const CHUNK = 100;

/** Rows in blocks, so that the browser lays out only the blocks near the screen */
function Rows({ rows, view }: { rows: DiffRow[]; view: PageDiff['view'] }) {
  const chunks: DiffRow[][] = [];
  for (let i = 0; i < rows.length; i += CHUNK) chunks.push(rows.slice(i, i + CHUNK));
  return (
    <>
      {chunks.map((chunk, i) => (
        <div key={i} role="rowgroup" className="diff-chunk" style={{ containIntrinsicBlockSize: `auto ${chunk.length * 28}px` }}>
          {chunk.map((row, j) => (
            <div key={j} role="row" className="diff-row" data-type={row.type} title={row.noise ? 'Differs by build noise only' : undefined}>
              <Side cell={row.before} row={row} side="before" view={view} />
              <Side cell={row.after} row={row} side="after" view={view} />
            </div>
          ))}
        </div>
      ))}
    </>
  );
}

const SIGN = { before: { sign: '−', word: 'Removed: ' }, after: { sign: '+', word: 'Added: ' } } as const;

function Side({ cell, row, side, view }: { cell?: DiffCell; row: DiffRow; side: 'before' | 'after'; view: PageDiff['view'] }) {
  if (!cell) return <div role="cell" className="diff-cell is-empty" data-side={side} />;
  const moved = row.type !== 'same';
  return (
    <div role="cell" className={`diff-cell ${moved ? 'is-changed' : ''}`} data-side={side}>
      <span className="diff-line">{view === 'text' ? (cell.tag ?? '') : count(cell.line)}</span>
      <span className="diff-sign" aria-hidden="true">
        {moved ? SIGN[side].sign : ''}
      </span>
      <span className="diff-text">
        {moved && <span className="sr-only">{SIGN[side].word}</span>}
        {cell.parts && row.type === 'changed'
          ? cell.parts.map((part, i) =>
              part.changed ? (
                side === 'before' ? <del key={i}>{part.text}</del> : <ins key={i}>{part.text}</ins>
              ) : part.noise ? (
                <span key={i} className="diff-noise" title="Differs by build noise only">
                  {part.text}
                </span>
              ) : (
                part.text
              )
            )
          : cell.text}
        {cell.clipped ? <span className="text-[var(--color-text-muted)]"> ({count(cell.clipped)} characters left out)</span> : null}
      </span>
    </div>
  );
}

export function Caret() {
  return (
    <svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true">
      <path d="M2 4l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  );
}
