/** The way from a number on the Compare screen to the pages it counts: the list in the closed row "Pages that changed", filtered */

import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { STAY } from '../../lib/navigation.js';
import { openRow } from '../charts/index.js';

/** The list's place on the screen, for what jumps to it */
export const CHANGED_PAGES = 'changed-pages';

export function ToPages({ search, className = 'compare-link', children }: { search: string; className?: string; children: ReactNode }) {
  return (
    <Link
      to={{ search }}
      state={STAY}
      className={className}
      onClick={(event) => {
        // The pages are in the row below: open it and go there, or a click here looks like nothing happened
        if (!event.metaKey && !event.ctrlKey && !event.shiftKey) openRow(CHANGED_PAGES);
      }}
    >
      {children}
    </Link>
  );
}
