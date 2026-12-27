/** Measurements: every number of the page beside the limit it is held to */

import { Status } from '../Status.js';
import { metricValue } from '../compare/words.js';
import { PAGE_FIELD_GROUPS, pageField } from '../../../src/storage/audits-db/page-explorer-model.js';
import type { PageLimit } from '../../../src/pages/page-limits.js';
import type { PageNumber } from '../../../electron/shared/ipc-types.js';
import { Block, Sentence, TableBox } from './parts.js';

/** The limit in words: "up to 800 ms", "300 or more" */
export function limitWords({ min, max, under }: PageLimit, unit: PageNumber['unit']): string {
  if (min !== undefined && max !== undefined) return `${metricValue(min, unit)} to ${metricValue(max, unit)}`;
  if (min !== undefined) return `${metricValue(min, unit)} or more`;
  return `${under ? 'under' : 'up to'} ${metricValue(max!, unit)}`;
}

export function Measurements({ numbers, state }: { numbers: PageNumber[]; /** What became of the page; null when the audit kept no row for it */ state: string | null }) {
  const groups = PAGE_FIELD_GROUPS.map((group) => ({ group, rows: numbers.filter((one) => pageField(one.name)?.group === group) })).filter(({ rows }) => rows.length > 0);
  if (numbers.length === 0) return <Sentence>{state === 'audited' ? 'No number is stored for this page.' : state === null ? 'This audit was stored by a version that kept no measurements. Audit the site again to get them.' : state === 'not-html' ? 'This URL is a file, not an HTML page: there is nothing to measure.' : state === 'error' || state === 'rate-limited' ? 'The page gave no answer to measure.' : 'This address redirects, so it has no page to measure.'}</Sentence>;
  return (
    <Block title="Measurements" note={state === 'redirect' ? 'This address only redirects: these numbers are of the address, and the page it ends at has its own.' : "Every number this audit measured on the page. A limit is the one the check uses unless seomator.toml sets another."}>
      <TableBox label="Measurements">
        <table className="tbl text-[13px] md:min-w-[560px]">
          {groups.map(({ group, rows }, at) => (
            <tbody key={group}>
              <tr>
                <th scope="colgroup" className="bg-[var(--color-bg)]">{group}</th>
                {at === 0 ? (
                  <>
                    <th scope="col" className="num bg-[var(--color-bg)]">Value</th>
                    <th scope="col" className="bg-[var(--color-bg)]">Limit</th>
                  </>
                ) : (
                  <th colSpan={2} className="bg-[var(--color-bg)]" aria-hidden="true" />
                )}
              </tr>
              {rows.map((one) => (
                <tr key={one.name}>
                  <td>{one.label}</td>
                  <td className="num figure">{metricValue(one.value, one.unit)}</td>
                  <td className="w-[45%]">
                    {one.limit && (
                      <span className="flex flex-wrap items-center gap-x-3">
                        <span className="figure text-[var(--color-text-muted)]">{limitWords(one.limit, one.unit)}</span>
                        {one.past && <Status status={one.past} />}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </TableBox>
    </Block>
  );
}
