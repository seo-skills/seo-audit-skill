/**
 * Score history as a hand-drawn SVG line.
 *
 * Recharts was 350 kB for one chart of at most twenty points. This is the
 * chart, in the page's own tokens, with no dependency.
 *
 * The line breaks where the scoring model changes, with a dashed rule naming
 * both models and a sentence under the chart: a jump across a new model is
 * the model's doing, not the site's, and one unbroken line would say otherwise.
 *
 * Audits of one page and crawls are two lines, for the same reason: one page
 * scoring 90 after a crawl scored 60 is not a site that got better. The scale
 * covers the scores there are, so a few points of movement can be seen.
 */

import { useLayoutEffect, useState, type ReactNode } from 'react';
import { Link, useInRouterContext } from 'react-router-dom';
import type { ScoreTrendPointDto } from '../../electron/shared/ipc-types.js';
import { chooseBaseline } from '../../src/storage/audits-db/audit-kinds.js';
import { describeScoringModelChange, scoringModelChanges } from '../../src/storage/audits-db/scoring-model.js';

interface TrendChartProps {
  points: ScoreTrendPointDto[];
  height?: number;
}

const PADDING = { top: 12, right: 12, bottom: 22, left: 30 };

/**
 * The fewest audits of one kind that make a line, as on the report of the same
 * audits. The threshold lives here alone: a page that repeats it hides the
 * section and with it the message explaining why there is no line yet.
 */
export const MIN_TREND_POINTS = 2;

const single = (point: ScoreTrendPointDto) => !(point.crawl ?? (point.pagesAudited ?? 2) > 1);

/** The crawls a later one was not held against, because they read far less of the site. The report's line leaves out the same ones. */
export function readTooLittle(points: readonly ScoreTrendPointDto[]): ScoreTrendPointDto[] {
  const left: ScoreTrendPointDto[] = [];
  let earlier = points.filter((point) => !single(point)).reverse();
  while (earlier.length > 1) {
    const [last, ...before] = earlier as [ScoreTrendPointDto, ...ScoreTrendPointDto[]];
    const { baseline, passedOver } = chooseBaseline(before, (point) => point.pagesAudited ?? 0, last.pagesAudited ?? 0);
    left.push(...passedOver);
    earlier = before.slice(before.indexOf(baseline!));
  }
  return left.reverse();
}

/** The scale's two ends: tens around the scores, never less than 20 apart, so noise is not drawn as a cliff */
export function scoreScale(scores: readonly number[]): [low: number, high: number] {
  let low = Math.max(0, Math.floor((Math.min(...scores) - 2) / 10) * 10);
  const high = Math.min(100, Math.max(Math.ceil((Math.max(...scores) + 2) / 10) * 10, low + 20));
  low = Math.min(low, high - 20);
  return [low, high];
}

const day = (date: string) => new Date(date).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
/** The count is of every URL asked for, which is more than the pages the checks judged */
const pagesOf = ({ pagesAudited }: ScoreTrendPointDto) => (pagesAudited === undefined ? '' : ` · ${pagesAudited.toLocaleString()} ${pagesAudited === 1 ? 'page' : 'pages, redirects and errors included'}`);

/** A point leads to its audit, wherever there is somewhere to lead */
function Point({ to, label, children }: { to: string | null; label: string; children: ReactNode }) {
  if (to === null) return <g>{children}</g>;
  return (
    <Link to={to} className="trend-point" aria-label={label}>
      {children}
    </Link>
  );
}

export function TrendChart({ points: all, height = 180 }: TrendChartProps) {
  // An audit that ended before its first page has a zero, and no score
  const scored = all.filter(({ pagesAudited }) => pagesAudited !== 0);
  const left = readTooLittle(scored);
  const points = scored.filter((point) => !left.includes(point));
  const linked = useInRouterContext();

  // The chart draws in the pixels it is shown at. A fixed 600-wide space
  // scaled to fit drew every label at about 5px on a phone, and left the
  // chart a 600px island in the middle of a wide window. The first width is
  // read before the browser paints, so no frame is drawn 600 wide first; the
  // observer follows the width after that.
  const [frame, setFrame] = useState<SVGSVGElement | null>(null);
  const [width, setWidth] = useState(600);
  useLayoutEffect(() => {
    if (!frame) return;
    const fit = (measured: number) => setWidth(Math.max(240, Math.round(measured)));
    fit(frame.getBoundingClientRect().width);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => entry && fit(entry.contentRect.width));
    observer.observe(frame);
    return () => observer.disconnect();
  }, [frame]);

  const without = left.length > 0 && (
    <p className="mt-2 text-[13px] text-[var(--color-text-muted)]">
      Without {left.slice(0, 2).map(({ date, pagesAudited = 0 }) => `${day(date)} (${pagesAudited.toLocaleString('en-US')} ${pagesAudited === 1 ? 'page' : 'pages'})`).join(', ')}
      {left.length > 2 && ` and ${left.length - 2} more`}: read too little of the site.
    </p>
  );

  // Of one kind: one page and a crawl are two lines, and one point is none
  const ofOnePage = points.filter(single).length;
  if (Math.max(ofOnePage, points.length - ofOnePage) < MIN_TREND_POINTS) {
    return (
      <div className="py-6 text-center text-sm text-[var(--color-text-muted)]">
        <p>
          {points.length === 0
            ? all.length > 0 ? 'No audit of this site has a score yet.' : 'No audits of this site yet.'
            : points.length === 1
              ? 'One score of this site so far. The next audit starts a line.'
              : 'One crawl and one audit of one page so far. They do not compare, so another of either starts a line.'}
        </p>
        {without}
      </div>
    );
  }

  const plotWidth = width - PADDING.left - PADDING.right;
  const plotHeight = height - PADDING.top - PADDING.bottom;

  const x = (index: number) => PADDING.left + (index / (points.length - 1)) * plotWidth;
  const [low, high] = scoreScale(points.map(({ score }) => score));
  const y = (score: number) => PADDING.top + ((high - score) / (high - low)) * plotHeight;

  const mixed = points.some(single) && !points.every(single);

  const bottom = PADDING.top + plotHeight;

  // One segment per scoring model: the line does not join two scores that
  // were computed differently.
  const modelChanges = scoringModelChanges(points);
  const modelChangeAt = new Map(modelChanges.map((change) => [change.index, change]));
  const segments: Array<{ from: number; to: number }> = [];
  let from = 0;
  for (const change of modelChanges) {
    segments.push({ from, to: change.index - 1 });
    from = change.index;
  }
  segments.push({ from, to: points.length - 1 });

  // Each change is drawn midway between the last point of one model and the
  // first of the next, named above the plot. A label that would overlap the
  // one before it is left out; the sentence under the chart names them all.
  const LABEL_CHAR_WIDTH = 7; // Geist Mono at 11px
  let labelEnd = -Infinity;
  const boundaries = modelChanges.map((change) => {
    const at = (x(change.index - 1) + x(change.index)) / 2;
    const text = describeScoringModelChange(change);
    const half = (text.length * LABEL_CHAR_WIDTH) / 2;
    const center = Math.min(Math.max(at, PADDING.left + half), width - PADDING.right - half);
    const labelled = center - half > labelEnd + 4;
    if (labelled) labelEnd = center + half;
    return { index: change.index, at, text, center, labelled };
  });

  // A point audited by a different engine version is marked: a score that
  // moved because the rules changed is not a score that moved because the
  // site changed. Where the scoring model changed too, its rule says more.
  const engineChangedAt = new Set<number>();
  points.forEach((point, index) => {
    const previous = points[index - 1];
    if (
      previous &&
      point.engineVersion &&
      previous.engineVersion &&
      point.engineVersion !== previous.engineVersion &&
      !modelChangeAt.has(index)
    ) {
      engineChangedAt.add(index);
    }
  });

  // Read aloud as "70, 72; scoring model 4 → 5; 85, 84"
  const spoken = segments
    .map((segment, i) => {
      const scores = points.slice(segment.from, segment.to + 1).map((p) => `${p.score}${mixed && single(p) ? ' (one page)' : ''}`).join(', ');
      return i === 0 ? scores : `scoring model ${describeScoringModelChange(modelChangeAt.get(segment.from)!)}; ${scores}`;
    })
    .join('; ');

  return (
    <>
      <svg
        ref={setFrame}
        viewBox={`0 0 ${width} ${height}`}
        className="w-full"
        style={{ height }}
        role={linked ? 'group' : 'img'}
        aria-label={`Score history: ${spoken}`}
      >
        {[low, (low + high) / 2, high].map((score) => (
          <g key={score}>
            <line
              x1={PADDING.left}
              y1={y(score)}
              x2={width - PADDING.right}
              y2={y(score)}
              stroke="var(--color-border)"
              strokeWidth="1"
            />
            <text
              x={PADDING.left - 6}
              y={y(score) + 4}
              textAnchor="end"
              fontSize="11"
              fill="var(--color-text-muted)"
            >
              {score}
            </text>
          </g>
        ))}

        {segments.flatMap((segment) =>
          [false, true].map((onePage) => {
            const line = points
              .slice(segment.from, segment.to + 1)
              .flatMap((point, i) => (mixed && single(point) !== onePage ? [] : [`${x(segment.from + i)},${y(point.score)}`]));
            if (line.length < 2 || (!mixed && onePage)) return null;
            return (
              <polyline
                key={`segment-${segment.from}-${onePage}`}
                data-segment=""
                points={line.join(' ')}
                fill="none"
                stroke={onePage ? 'var(--color-text-muted)' : 'var(--color-accent)'}
                strokeWidth={onePage ? 1.5 : 2}
                strokeDasharray={onePage ? '2 4' : undefined}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            );
          })
        )}

        {[points[0]!, points.at(-1)!].map((point, last) => (
          <text key={last} x={last ? width - PADDING.right : PADDING.left} y={height - 4} textAnchor={last ? 'end' : 'start'} fontSize="11" fill="var(--color-text-muted)">
            {day(point.date)}
          </text>
        ))}

        {boundaries.map((boundary) => (
          <g key={`model-${boundary.index}`} data-scoring-model-change="">
            <line
              x1={boundary.at}
              y1={PADDING.top}
              x2={boundary.at}
              y2={bottom}
              stroke="var(--color-text-muted)"
              strokeWidth="1"
              strokeDasharray="4 3"
            />
            {boundary.labelled && (
              <text
                x={boundary.center}
                y={PADDING.top - 3}
                textAnchor="middle"
                fontSize="11"
                fontFamily="var(--font-mono)"
                fill="var(--color-text-muted)"
              >
                {boundary.text}
              </text>
            )}
          </g>
        ))}

        {points.map((point, index) => (
          <g key={point.auditId}>
            {engineChangedAt.has(index) && (
              <line
                x1={x(index)}
                y1={PADDING.top}
                x2={x(index)}
                y2={bottom}
                stroke="var(--color-warn)"
                strokeWidth="1"
                strokeDasharray="3 3"
              />
            )}
            <Point to={linked ? `/audits/${point.auditId}` : null} label={`Audit of ${new Date(point.date).toLocaleString()}: score ${point.score}${pagesOf(point)}`}>
              {/* Room for a finger; the mark itself is 8px */}
              <circle cx={x(index)} cy={y(point.score)} r="12" fill="transparent" />
              {mixed && single(point) ? (
                <rect className="trend-mark" x={x(index) - 3.5} y={y(point.score) - 3.5} width="7" height="7" fill="var(--color-bg-elevated)" stroke="var(--color-text-muted)" strokeWidth="2" />
              ) : (
                <circle className="trend-mark" cx={x(index)} cy={y(point.score)} r="4" fill="var(--color-bg-elevated)" stroke="var(--color-accent)" strokeWidth="2" />
              )}
              <title>
                {`${point.score}/100 · ${new Date(point.date).toLocaleString()}${pagesOf(point)}` +
                  (engineChangedAt.has(index) ? ` · engine ${point.engineVersion}` : '') +
                  (modelChangeAt.has(index) ? ` · scoring model ${describeScoringModelChange(modelChangeAt.get(index)!)}` : '')}
              </title>
            </Point>
          </g>
        ))}
      </svg>
      {without}
      {mixed && (
        <p className="mt-2 text-[13px] text-[var(--color-text-muted)]">
          Round points are crawls of several pages; square points, on the dotted line, are audits of one page. Compare each with its own kind.
        </p>
      )}
      {modelChanges.length > 0 && (
        <p className="mt-2 text-[13px] text-[var(--color-text-muted)]">
          The line breaks where the scoring model changed ({modelChanges.map(describeScoringModelChange).join(', ')}). The
          scoring model is how the checks add up to a score; a new one moves scores with nothing changed on the site, so a
          jump across a break is not the site's doing.
        </p>
      )}
    </>
  );
}
