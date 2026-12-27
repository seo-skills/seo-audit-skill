/**
 * The sections of a report, as links under its name. A report is many screens
 * long and its first ones are tables of links, so without these a reader with a
 * keyboard went through every fix to reach the checks. A link moves the focus
 * to the section, and Tab goes on from there.
 */

import { useEffect, useState } from 'react';
import { JumpLink } from './JumpLink.js';

const SECTIONS: ReadonlyArray<[id: string, label: string]> = [
  ['fix-queue', 'Fix queue'],
  ['points-went', 'Points'],
  ['gaps', 'Not measured'],
  ['site', 'Site'],
  ['all-checks', 'All checks'],
  ['custom-checks', 'Custom checks'],
  ['numbers', 'About the numbers'],
];

export function SectionLinks() {
  // What a report has depends on what its audit read, and each section decides that itself
  const [here, setHere] = useState('');
  useEffect(() => {
    setHere(SECTIONS.map(([id]) => id).filter((id) => document.getElementById(id)).join(' '));
  });
  const ids = here.split(' ');
  return (
    <nav aria-label="Sections of this report" className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
      {SECTIONS.filter(([id]) => ids.includes(id)).map(([id, label]) => (
        <JumpLink key={id} to={id} className="py-0.5 text-[var(--color-text-secondary)] underline underline-offset-[3px] hover:text-[var(--color-text)]">
          {label}
        </JumpLink>
      ))}
    </nav>
  );
}
