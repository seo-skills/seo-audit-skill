/**
 * robots.txt line by line, and the URLs the sitemaps gained and lost. Added and
 * removed are not good and bad, so neither is green or red.
 */

import type { SiteChanges, SitemapUrls } from '../../../src/storage/audits-db/crawl-diff-model.js';
import { count } from './words.js';

/** For the closed row: what became of robots.txt */
export function robotsAnswer({ robots }: SiteChanges): string {
  const said = {
    same: 'The same in both audits.',
    absent: 'Neither audit found one.',
    'not-compared': `Not compared: ${robots.why}.`,
    changed: `${count(robots.linesAdded)} ${robots.linesAdded === 1 ? 'line' : 'lines'} added, ${count(robots.linesRemoved)} removed.`,
    added: 'Not there before.',
    removed: 'No longer there.',
  }[robots.state];
  return said + (robots.why && robots.state !== 'not-compared' ? ` ${robots.why}.` : '');
}

export function RobotsChanges({ site: { robots } }: { site: SiteChanges }) {
  return (
    <>
      {robots.lines.length > 0 && (
        <div className="border border-[var(--color-border)] bg-[var(--color-bg-elevated)] py-1 mt-3 overflow-auto max-h-[420px]" tabIndex={0} role="region" aria-label="robots.txt changes">
          <table className="w-full font-mono text-xs leading-5" aria-label="robots.txt, before and after">
            <tbody>
              {robots.lines.map((line, index) => (
                <tr
                  key={index}
                  className={line.kind === 'added' || line.kind === 'removed' ? 'bg-[var(--color-bg-hover)]' : 'text-[var(--color-text-muted)]'}
                >
                  <td className="w-6 pl-3 select-none">
                    {line.kind === 'added' ? '+' : line.kind === 'removed' ? '−' : ''}
                    {(line.kind === 'added' || line.kind === 'removed') && <span className="sr-only">{line.kind}</span>}
                  </td>
                  <td className={`pr-3 whitespace-pre-wrap [overflow-wrap:anywhere] ${line.kind === 'removed' ? 'line-through' : ''}`}>
                    {line.kind === 'skipped' ? `… ${line.text} unchanged lines` : line.text || ' '}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {robots.lines.length === 0 && <p className="text-[13px] text-[var(--color-text-secondary)]">No line to show.</p>}
    </>
  );
}

/** For the closed row: the URLs the sitemaps list, before and after */
export function sitemapAnswer({ sitemap }: SiteChanges): string {
  if (sitemap.state === 'not-compared') return `Not compared: ${sitemap.why}.`;
  const { before, after, added, removed } = sitemap;
  const counts = before === null || after === null ? '' : `${count(before)} → ${count(after)} URLs`;
  const moved = added.total + removed.total === 0 ? 'the same URLs' : `${count(added.total)} added, ${count(removed.total)} removed`;
  return [counts, moved].filter(Boolean).join(', ');
}

export function SitemapChanges({ site: { sitemap } }: { site: SiteChanges }) {
  if (sitemap.state === 'not-compared' || sitemap.added.total + sitemap.removed.total === 0) return <p className="text-[13px] text-[var(--color-text-secondary)]">No URL to show.</p>;
  return (
    <>
      <UrlList sign="+" word="added" list={sitemap.added} />
      <UrlList sign="−" word="removed" list={sitemap.removed} />
    </>
  );
}

function UrlList({ sign, word, list }: { sign: string; word: string; list: SitemapUrls }) {
  if (list.total === 0) return null;
  const left = list.total - list.urls.length;
  return (
    <div className="mt-3">
      <h4 className="label">
        {count(list.total)} {word}
      </h4>
      {list.uncertain && <p className="text-xs text-[var(--color-text-muted)]">{list.uncertain}</p>}
      <ul className="tbl mt-1 max-h-[240px] overflow-y-auto font-mono text-xs leading-5 py-1" tabIndex={0} aria-label={`Sitemap URLs ${word}`}>
        {list.urls.map((url) => (
          <li key={url} className="px-3 [overflow-wrap:anywhere]">
            <span aria-hidden="true">{sign} </span>
            {url}
          </li>
        ))}
        {left > 0 && <li className="px-3 text-[var(--color-text-muted)]">…and {count(left)} more</li>}
      </ul>
    </div>
  );
}
