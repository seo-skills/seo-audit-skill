/**
 * Which hosts a crawl covered, with their pages, and which hosts of the same
 * domain its pages link to that it left out. Nothing for a crawl that kept to
 * one host and found links to no other.
 */
import type { AuditCoverage } from '../../src/types.js';

interface HostsCoveredProps {
  hosts?: AuditCoverage['hosts'];
  outOfScope?: AuditCoverage['outOfScope'];
  /** How many hosts were left out; `outOfScope` lists the first of them */
  outOfScopeHosts?: number;
}

const count = (n: number) => n.toLocaleString('en-US');

export function HostsCovered({ hosts, outOfScope, outOfScopeHosts }: HostsCoveredProps) {
  if (!hosts?.length && !outOfScope?.length) return null;
  const more = (outOfScopeHosts ?? 0) - (outOfScope?.length ?? 0);
  return (
    <>
      <h4 className="text-sm font-semibold mt-4 mb-2" style={{ color: 'var(--color-text)' }}>
        Hosts
      </h4>
      <div className="overflow-x-auto">
        <table className="tbl text-[13px]">
          <thead>
            <tr>
              <th scope="col">Host</th>
              <th scope="col" className="num">Pages</th>
              <th scope="col">In this crawl</th>
            </tr>
          </thead>
          <tbody>
            {hosts?.map((row) => (
              <HostRow
                key={row.host}
                host={row.host}
                pages={count(row.pages)}
                note={
                  [
                    row.pages > 0 ? 'crawled' : 'no page led to it',
                    row.crawlDelayMs && `${row.crawlDelayMs / 1000} s between requests`,
                    row.robotsTxtProblem && 'robots.txt could not be read',
                    row.notCrawled && `${count(row.notCrawled)} more found, over its limit`,
                  ]
                    .filter(Boolean)
                    .join(', ')
                }
              />
            ))}
            {outOfScope?.map((row) => (
              <HostRow
                key={row.host}
                host={row.host}
                pages=""
                note={`not crawled${row.excluded ? ' (left out on purpose)' : ''}; ${count(row.pages)} page${row.pages === 1 ? ' links' : 's link'} to it`}
              />
            ))}
          </tbody>
        </table>
      </div>
      {outOfScope?.some((row) => !row.excluded) && (
        <p className="text-xs mt-1" style={{ color: 'var(--color-text-muted)' }}>
          {more > 0 && `and ${count(more)} more not crawled. `}
          Crawl them with “Include subdomains” in the run form, or --include-subdomains.
        </p>
      )}
    </>
  );
}

function HostRow({ host, pages, note }: { host: string; pages: string; note: string }) {
  return (
    <tr>
      <td style={{ overflowWrap: 'anywhere' }}>{host}</td>
      <td className="num figure">{pages}</td>
      <td style={{ color: 'var(--color-text-secondary)' }}>{note}</td>
    </tr>
  );
}
