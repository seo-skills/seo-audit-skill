/** History: the page in the site's other audits, each a way to compare with it */

import { Link } from 'react-router-dom';
import { formatDate } from '../../lib/format.js';
import { pageHref } from '../../lib/page-links.js';
import { count, metricValue } from '../compare/words.js';
import type { PageDetailDto, PageNumber } from '../../../electron/shared/ipc-types.js';
import type { Panel } from './usePanel.js';
import { Block, LINK, Muted, SectionLink, Sentence, TableBox, named } from './parts.js';

export function History({ detail, panel }: { detail: PageDetailDto; panel: Panel }) {
  const { history, audit, url } = detail;
  const number = (value: number | null | undefined, unit: PageNumber['unit'] = 'count') => (value === null || value === undefined ? <Muted>–</Muted> : metricValue(value, unit));
  if (history.length < 2) {
    return (
      <Block title="History of this page">
        <Sentence>This is the only completed audit of the site. Audit it again to see how the page changes.</Sentence>
      </Block>
    );
  }
  return (
    <Block title="History of this page" note={`The site's last ${count(history.length)} completed audits. Fails and warnings are the scored ones; advisory results are counted beside them.`}>
      <TableBox label="The page in the site's audits">
        <table className="tbl tbl-tight text-[13px] min-w-[780px]">
          <thead>
            <tr>
              <th scope="col">Audit</th>
              <th scope="col" className="num">Status</th>
              <th scope="col" className="num">Fails</th>
              <th scope="col" className="num">Warnings</th>
              <th scope="col" className="num">Advisory</th>
              <th scope="col">Title</th>
              <th scope="col">Indexability</th>
              <th scope="col" className="num">Words</th>
              <th scope="col" className="num">Response</th>
              <th scope="col" className="num">LCP</th>
            </tr>
          </thead>
          <tbody>
            {history.map(({ auditId, startedAt, page, why, html }) => {
              const own = auditId === audit.auditId;
              const status = page && (page.firstStatus || page.statusCode || null);
              return (
                <tr key={auditId} aria-current={own ? 'true' : undefined} className={own ? 'bg-[var(--color-bg-hover)]' : undefined}>
                  <td className="whitespace-nowrap">
                    {own || !page ? formatDate(startedAt, history.map((row) => row.startedAt)) : <Link className={LINK} to={pageHref(auditId, url)}>{formatDate(startedAt, history.map((row) => row.startedAt))}</Link>}
                    {own && <div className="text-[var(--color-text-secondary)]">this audit</div>}
                    {!own && page && (
                      <div className="mt-1 flex gap-3 text-xs">
                        <SectionLink panel={panel} change={{ section: 'changes', against: auditId }}>Changes since</SectionLink>
                        {html && detail.html.source && <SectionLink panel={panel} change={{ section: 'source', against: auditId }}>Source</SectionLink>}
                      </div>
                    )}
                  </td>
                  {page ? (
                    <>
                      <td className="num figure" style={status !== null && status >= 400 ? { color: 'var(--color-fail)' } : undefined}>{status ?? <Muted>no answer</Muted>}</td>
                      <td className="num figure">{count(page.failCount - page.advisoryFails)}</td>
                      <td className="num figure">{count(page.warnCount - page.advisoryWarns)}</td>
                      <td className="num figure"><Muted>{count(page.advisoryFails + page.advisoryWarns)}</Muted></td>
                      <td className="min-w-[140px] [overflow-wrap:anywhere]">{page.title || <Muted>none</Muted>}</td>
                      <td>{page.redirects > 0 && (page.state === 'audited' || page.state === 'redirect') ? 'Redirect' : named('indexability', page.indexability)}</td>
                      <td className="num figure">{number(page.wordCount)}</td>
                      <td className="num figure">{number(page.responseMs, 'ms')}</td>
                      <td className="num figure">{number(page.lcpMs, 'ms')}</td>
                    </>
                  ) : (
                    <td colSpan={9}><Muted>{why}</Muted></td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </TableBox>
    </Block>
  );
}
