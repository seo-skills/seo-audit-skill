/**
 * robots.txt line by line, and the URLs the sitemaps gained and lost. Added and
 * removed are not good and bad, so neither is green or red.
 */

import type { SiteChanges, SitemapUrls } from '../../../src/storage/audits-db/crawl-diff-model.js';
import { Section, count } from './words.js';

export function SiteFiles({ site: { robots, sitemap } }: { site: SiteChanges }) {
  const robotsText = {
    same: 'The same in both audits.',
    absent: 'Neither audit found one.',
    'not-compared': `Not compared: ${robots.why}.`,
    changed: `${count(robots.linesAdded)} added, ${count(robots.linesRemoved)} removed.`,
    added: 'Not there before.',
    removed: 'No longer there.',
  }[robots.state];

  return (
    <Section title="robots.txt and sitemaps">
      <div className="grid gap-8 lg:grid-cols-2">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold">robots.txt</h3>
          <p className="text-[13px] text-[var(--color-text-secondary)]">
            {robotsText}
            {robots.why && robots.state !== 'not-compared' && ` ${robots.why}.`}
          </p>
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
        </div>
        <div className="min-w-0">
          <h3 className="text-sm font-semibold">Sitemap URLs</h3>
          {sitemap.state === 'not-compared' ? (
            <p className="text-[13px] text-[var(--color-text-secondary)]">Not compared: {sitemap.why}.</p>
          ) : (
            <>
              <p className="text-[13px] text-[var(--color-text-secondary)]">
                <span className="figure">
                  {count(sitemap.before ?? 0)} → {count(sitemap.after ?? 0)}
                </span>
                {sitemap.added.total + sitemap.removed.total === 0 && ', the same URLs.'}
              </p>
              <UrlList sign="+" word="added" list={sitemap.added} />
              <UrlList sign="−" word="removed" list={sitemap.removed} />
            </>
          )}
        </div>
      </div>
    </Section>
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
