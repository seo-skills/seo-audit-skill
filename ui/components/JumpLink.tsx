/**
 * A link to a place on the same screen.
 *
 * Not a plain `href="#place"`: the desktop app keeps its route in the hash, so
 * there that link left the screen for "That page does not exist"; and in the
 * browser it cost a step of Back.
 */

import type { ReactNode } from 'react';
import { jumpTo } from '../lib/navigation.js';

export function JumpLink({ to, className, children }: { to: string; className?: string; children: ReactNode }) {
  return (
    <a
      href={`#${to}`}
      className={className}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey) return;
        event.preventDefault();
        jumpTo(to);
      }}
    >
      {children}
    </a>
  );
}
