/** The way up from a view. Back when there is a list behind it, which keeps the list's filters; else a link to it. */

import type { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';

export function BackLink({ to, children }: { to: string; children: ReactNode }) {
  const navigate = useNavigate();
  return (
    <Link
      to={to}
      className="hover:text-[var(--color-text)]"
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || !(window.history.state as { idx?: number } | null)?.idx) return;
        event.preventDefault();
        navigate(-1);
      }}
    >
      ← {children}
    </Link>
  );
}
