/** For tests: one section of the panel, drawn to text from what a database really answers */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import type { AuditsDatabase } from '../../../src/storage/audits-db/index.js';
import { comparePage } from '../../../src/dashboard/comparison.js';
import { listAuditLinks } from '../../../src/dashboard/links.js';
import { getPageContents } from '../../../src/dashboard/page-contents.js';
import { getPageDetail } from '../../../src/dashboard/pages.js';
import { readPanel, type SectionId } from '../../lib/panel-address.js';
import type { PageRead } from '../../lib/usePageRead.js';
import { LinksView, linkQueryOf } from './Links.js';
import { Facts } from './Overview.js';
import { PanelSection, auditPair, sectionCounts, sourceAgainst } from './PagePanel.js';
import { PanelContext, usePanel } from './usePanel.js';

export const answered = <T>(data: T | null | undefined): PageRead<T> => ({ data, error: null, serverGone: false, stale: false, notFound: false, loading: data === undefined, reload: () => {} });

export function readAll(db: AuditsDatabase, auditId: string, url: string, asked?: string | null) {
  const detail = getPageDetail(db, auditId, url);
  const [to, from] = (['in', 'out'] as const).map((direction) => listAuditLinks(db, auditId, url, { direction, limit: 1 }));
  const links = { stored: to?.stored ?? false, in: to?.counts ?? null, out: from?.crawled ? from.counts : null };
  const contents = getPageContents(db, auditId, url);
  const pair = auditPair(auditId, detail?.history ?? [], asked, undefined);
  const comparison = pair ? comparePage(db, pair.after, pair.before, url) : null;
  return { detail, links, contents, pair, comparison, counts: sectionCounts(detail, links, contents, comparison), against: sourceAgainst(auditId, detail, asked, undefined) };
}

/** What Overview has behind its "The page" row */
export function drawFacts(db: AuditsDatabase, auditId: string, url: string): string {
  const { detail, links } = readAll(db, auditId, url);
  const Row = () => createElement(Facts, { detail: detail!, panel: usePanel(), linksIn: links.in, linksStored: links.stored });
  return renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: [`/audits/${auditId}/pages?${new URLSearchParams({ page: url })}`] }, createElement(Row)));
}

export function drawSection(db: AuditsDatabase, auditId: string, url: string, section: SectionId, more = ''): string {
  const at = `/audits/${auditId}/pages?${new URLSearchParams({ page: url, section })}${more}`;
  const { detail, links, contents, pair, comparison, against } = readAll(db, auditId, url, readPanel(new URLSearchParams(at.split('?')[1]))!.against);
  const Section = () => {
    const panel = usePanel();
    // The link list reads its own rows; drawn to text, nothing would answer it
    const direction = section === 'links-in' ? 'in' : 'out';
    const query = linkQueryOf(panel.params, direction);
    const list = section.startsWith('links') ? listAuditLinks(db, auditId, url, query) : null;
    return createElement(
      PanelContext.Provider,
      { value: panel },
      list
        ? createElement(LinksView, { data: list, query, panel, page: detail?.page ?? null, auditId })
        : createElement(PanelSection, {
            panel, auditId, url, section, pair, detail: answered(detail), links: answered(links), contents: answered(contents), schema: answered(undefined), comparison: answered(comparison),
            check: panel.address!.check, source: { view: panel.address!.source, against }, expanded: false,
          })
    );
  };
  return renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: [at] }, createElement(Section)));
}
