/** A column header that orders its table */

import type { ReactNode } from 'react';

export function SortHead({ name, sort, onSort, number = false, title, children }: { name: string; /** As the address has it: `name`, `-pages` */ sort: string; onSort: (name: string) => void; number?: boolean; title?: string; children: ReactNode }) {
  const sorted = sort.replace(/^-/, '') === name;
  const descending = sort.startsWith('-');
  return (
    <th scope="col" className={number ? 'num' : undefined} aria-sort={sorted ? (descending ? 'descending' : 'ascending') : undefined}>
      <button type="button" className="tbl-sort" title={title} onClick={() => onSort(name)}>
        {children}
        {sorted && <span aria-hidden="true">{descending ? '↓' : '↑'}</span>}
      </button>
    </th>
  );
}
