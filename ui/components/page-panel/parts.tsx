/** Small pieces every section of the page panel is written with */

import type { ReactNode } from 'react';
import { Link, type LinkProps } from 'react-router-dom';
import { UrlText } from '../UrlText.js';
import { LivePage } from '../LivePage.js';
import { count } from '../compare/words.js';
import { pageValue } from '../../lib/page-list.js';
import { pageField } from '../../../src/storage/audits-db/page-explorer-model.js';
import type { PageRead } from '../../lib/usePageRead.js';
import type { Panel } from './usePanel.js';

export const LINK = 'underline underline-offset-[3px]';

export const Muted = ({ children }: { children: ReactNode }) => <span className="text-[var(--color-text-muted)]">{children}</span>;

/** A value as the page list writes it */
export const named = (field: string, value: string | null): string => pageValue(value, pageField(field)!) ?? 'not known';

/** `+8 advisory`, beside a count of scored checks: advisory ones are reported and never scored */
export const PlusAdvisory = ({ n }: { n: number }) => (n > 0 ? <small className="ml-1.5 whitespace-nowrap font-sans text-xs font-normal text-[var(--color-text-muted)]">+{count(n)} advisory</small> : null);

/** `28 +8 advisory` */
export const Tally = ({ scored, advisory }: { scored: number; advisory: number }) => (
  <span className="figure">
    {count(scored)}
    {advisory > 0 && ' '}
    <PlusAdvisory n={advisory} />
  </span>
);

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
export function SectionLink({ panel, change, children, className = LINK, title }: { title?: string; panel: Panel; change: Parameters<Panel['at']>[0]; children: ReactNode; className?: string }) {
  return (
    <Link {...(panel.at(change) as LinkProps)} className={className} title={title}>
      {children}
    </Link>
  );
}

/** An address in a `UrlList`: opens in the panel when the audit has its page, and on the site either way */
export function PageAddress({ url, page, panel }: { url: string; /** The address the audit has it under, when it has it */ page: string | null; panel: Panel }) {
  const text = <UrlText url={url} />;
  return (
    <span className="flex items-center gap-1 min-w-0">
      {page ? (
        <Link {...(panel.to(page) as LinkProps)} className="min-w-0 flex-1 font-mono text-xs underline-offset-[3px] underline">
          {text}
        </Link>
      ) : (
        <span className="min-w-0 flex-1 font-mono text-xs">
          {text}
        </span>
      )}
      <LivePage url={url} />
    </span>
  );
}

/** Why no check ran on an address that is no page of its own, or that they found nothing to report */
export function nothingFound(state: string | null): string {
  switch (state) {
    case 'audited':
    case null:
      return 'No scored check failed or warned on this page.';
    case 'redirect':
      return 'This address only redirects. The redirect was checked and nothing is wrong with it; what the other checks found is on the page it ends at.';
    case 'redirect-loop':
      return 'This address redirects in a loop, so there is no page to check: only the loop was.';
    case 'off-host':
      return 'This address redirects to another site, and its pages are not checked.';
    case 'not-html':
      return 'This URL is a file, not an HTML page, so no check ran on it.';
    case 'rate-limited':
      return 'The site rate-limited the request, so no check could run on it.';
    default:
      return 'The page gave no answer, so no check could run on it.';
  }
}
