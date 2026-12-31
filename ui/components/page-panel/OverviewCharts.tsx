/** The two small charts of Overview: the page's issues over the site's audits, and where the links to it stand */

import { useLayoutEffect, useRef } from 'react';
import { getReads } from '../../lib/api-client.js';
import { LINK_PREFIX } from '../../lib/panel-address.js';
import { pageHref } from '../../lib/page-links.js';
import { usePageRead } from '../../lib/usePageRead.js';
import { LINK_PLACEMENTS } from '../../../src/storage/audits-db/links-model.js';
import type { PageDetailDto } from '../../../electron/shared/ipc-types.js';
import { Bars, Columns, type ChartUnit } from '../charts/index.js';
import { count } from '../compare/words.js';
import { WHERE_WORDS, listedLinks, type LinkTotals } from './Links.js';
import type { Panel } from './usePanel.js';
import { Block, SectionLink, Sentence, pending } from './parts.js';
import './panel.css';

const ISSUES: ChartUnit = ['issue', 'issues'];
const LINKS: ChartUnit = ['link', 'links'];

const day = (date: string) => new Date(date).toLocaleDateString('en-US', { day: 'numeric', month: 'short' });

export const OverviewCharts = ({ detail, panel, linksIn }: { detail: PageDetailDto; panel: Panel; linksIn: LinkTotals | null }) => (
  <div className="panel-charts">
    <div>
      <ByAudit detail={detail} panel={panel} />
      {linksIn && <ByPlace detail={detail} panel={panel} linksIn={linksIn} />}
    </div>
  </div>
);

/** The scored fails and warnings, which is what the Issues section of each audit counts */
function ByAudit({ detail: { history, url }, panel }: { detail: PageDetailDto; panel: Panel }) {
  const box = useRef<HTMLDivElement>(null);
  // Of more audits than have room, the last ones are what is asked about
  useLayoutEffect(() => {
    const list = box.current?.querySelector('.chart-columns');
    if (list) list.scrollLeft = list.scrollWidth;
  }, [history.length]);
  if (history.length < 2) return null;
  return (
    <div ref={box} className="min-w-0">
      <Block title="Issues on this page, by audit" aside={<SectionLink panel={panel} change={{ section: 'history' }}>History</SectionLink>}>
        <Columns
          label="Issues on this page, by audit"
          unit={ISSUES}
          height={84}
          columns={[...history].reverse().map(({ auditId, startedAt, page }) => ({
            id: auditId,
            label: day(startedAt),
            value: page && page.failCount - page.advisoryFails + page.warnCount - page.advisoryWarns,
            to: page && pageHref(auditId, url, { section: 'issues' }),
          }))}
        />
      </Block>
    </div>
  );
}

/** Each number is the length of the list it opens, so canonicals and redirects are in it as they are in that list */
function ByPlace({ detail: { audit, url }, panel, linksIn }: { detail: PageDetailDto; panel: Panel; linksIn: LinkTotals }) {
  const listed = listedLinks(linksIn);
  const read = usePageRead(listed > 0 ? `${audit.auditId} ${url}` : null, () =>
    Promise.all(LINK_PLACEMENTS.map((placement) => getReads().listLinks(audit.auditId, url, { direction: 'in', placement, limit: 1 })))
  );
  const others = listed - linksIn.links;
  return (
    <Block title="Links in, by place">
      {listed === 0 ? (
        <Sentence>No other page of this crawl links here.</Sentence>
      ) : read.data ? (
        <>
          <Bars
            label="Links in, by place"
            kind="ranges"
            unit={LINKS}
            nameWidth={84}
            parts={LINK_PLACEMENTS.map((place, i) => ({ id: place, label: WHERE_WORDS[place], value: read.data![i]?.total ?? null, tone: 'neutral' as const, to: `?${panel.at({ section: 'links-in', ...placeOnly(panel.params, place) }).to.search.slice(1)}` }))}
          />
          {others > 0 && <p className="mt-2 text-xs text-[var(--color-text-muted)]">With {count(others)} canonical or redirect, which {others === 1 ? 'is' : 'are'} listed as content.</p>}
        </>
      ) : (
        pending(read, 'The places of the links')
      )}
    </Block>
  );
}

/** That place and no other filter of the list, or its number would be another */
function placeOnly(params: URLSearchParams, place: string): Record<string, string | null> {
  return { ...Object.fromEntries([...params.keys()].filter((key) => key.startsWith(LINK_PREFIX)).map((key) => [key, null])), [`${LINK_PREFIX}place`]: place };
}
