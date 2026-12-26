/** The way out to the live page, beside a link to what the audit stored about it */

import { safeHref } from '../lib/format.js';

export function LivePage({ url }: { url: string }) {
  return (
    <a
      href={safeHref(url)}
      target="_blank"
      rel="noopener noreferrer"
      title="Open the live page"
      aria-label={`Open ${url} on the site`}
      className="inline-flex items-center justify-center min-w-6 min-h-6 text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
    >
      <span aria-hidden="true">↗</span>
    </a>
  );
}
