/** Small pieces every section of the page panel is written with */

import type { ReactNode } from 'react';
import { Link, type LinkProps } from 'react-router-dom';
import { copyWholeUrl, UrlText } from '../UrlText.js';
import { LivePage } from '../LivePage.js';
import { pageValue } from '../../lib/page-list.js';
import { pageField } from '../../../src/storage/audits-db/page-explorer-model.js';
import type { PageRead } from '../../lib/usePageRead.js';
import type { Panel } from './usePanel.js';

export const LINK = 'underline underline-offset-[3px]';

export const Muted = ({ children }: { children: ReactNode }) => <span className="text-[var(--color-text-muted)]">{children}</span>;

/** A value as the page list writes it */
export const named = (field: string, value: string | null): string => pageValue(value, pageField(field)!) ?? 'not known';

/** One part of a section: a heading, what to know about it, its content */
export function Block({ title, note, aside, children }: { title: ReactNode; note?: ReactNode; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="mb-7 last:mb-0">
      <div className="flex flex-wrap items-baseline gap-x-3 mb-2.5">
        <h3 className="text-base leading-6 font-semibold">{title}</h3>
        {aside && <div className="ml-auto flex text-[13px]">{aside}</div>}
      </div>
      {note && <p className="-mt-1.5 mb-3 text-[13px] text-[var(--color-text-secondary)] max-w-[80ch]">{note}</p>}
      {children}
    </section>
  );
}

/** A table wider than its box scrolls inside it, from the keyboard too */
export function TableBox({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="relative overflow-x-auto" tabIndex={0} role="region" aria-label={label}>
      {children}
    </div>
  );
}

export const Sentence = ({ children }: { children: ReactNode }) => <p className="text-[13px] text-[var(--color-text-secondary)] max-w-[80ch]">{children}</p>;

/** What stands in for a section that is not there yet, or could not be read; null when it is */
export function pending(read: PageRead<unknown>, what: string): ReactNode {
  if (read.error) {
    return (
      <p role="alert" className="text-[13px]" style={{ color: 'var(--color-fail)' }}>
        {what} could not be read: {read.error}{' '}
        <button type="button" className={LINK} onClick={read.reload}>
          Try again
        </button>
      </p>
    );
  }
  if (read.data === undefined) return <p className="late text-[13px] text-[var(--color-text-muted)]">Reading…</p>;
  return null;
}

/** A link to another section of the same page */
export function SectionLink({ panel, change, children, className = LINK }: { panel: Panel; change: Parameters<Panel['at']>[0]; children: ReactNode; className?: string }) {
  return (
    <Link {...(panel.at(change) as LinkProps)} className={className}>
      {children}
    </Link>
  );
}

/** An address in a list: opens in the panel when the audit has its page, and on the site either way */
export function PageAddress({ url, page, panel, siteHost }: { url: string; /** The address the audit has it under, when it has it */ page: string | null; panel: Panel; /** The page's own host, which need not be repeated */ siteHost: string }) {
  let host = '';
  try {
    host = new URL(url).host;
  } catch {
    // Not a URL: written whole
  }
  const text = <UrlText url={url} withHost={host !== siteHost} />;
  return (
    <span className="flex items-center gap-1 min-w-0" onCopy={(event) => copyWholeUrl(event, url)}>
      {page ? (
        <Link {...(panel.to(page) as LinkProps)} title={url} className="min-w-0 flex-1 font-mono text-xs underline-offset-[3px] underline">
          {text}
        </Link>
      ) : (
        <span title={url} className="min-w-0 flex-1 font-mono text-xs">
          {text}
        </span>
      )}
      <LivePage url={url} />
    </span>
  );
}
