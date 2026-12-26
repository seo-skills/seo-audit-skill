/**
 * A URL on one line: its path, cut in the middle, since both ends say which
 * page it is. The whole of it stays in the text, for a screen reader, for
 * find and for copying.
 */

import type { ClipboardEvent } from 'react';

/** Characters kept at the end of a path that does not fit */
const TAIL = 16;

export function urlParts(url: string): { origin: string; host: string; head: string; tail: string } {
  let origin = '';
  let host = '';
  try {
    const parsed = new URL(url);
    // As written, not as the parser would spell it
    if (url.toLowerCase().startsWith(parsed.origin)) [origin, host] = [url.slice(0, parsed.origin.length), parsed.host];
  } catch {
    // Not a URL: shown as it is
  }
  const path = url.slice(origin.length) || '/';
  const cut = path.length > TAIL * 2 ? path.length - TAIL : path.length;
  return { origin, host, head: path.slice(0, cut), tail: path.slice(cut) };
}

export function UrlText({ url, withHost = false }: { url: string; /** The list has several hosts */ withHost?: boolean }) {
  const { origin, host, head, tail } = urlParts(url);
  return (
    <span className="url-text">
      <span className="url-head" style={tail ? { maxWidth: `calc(100% - ${tail.length}ch)` } : undefined}>
        <span className="sr-only">{withHost ? origin.slice(0, origin.length - host.length) : origin}</span>
        {withHost && <span className="text-[var(--color-text-muted)]">{host}</span>}
        {head}
      </span>
      {tail && <span className="url-tail">{tail}</span>}
    </span>
  );
}

/** Copying what is selected inside a shortened URL copies all of it */
export function copyWholeUrl(event: ClipboardEvent<HTMLElement>, url: string): void {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed) return;
  if (!event.currentTarget.contains(selection.anchorNode) || !event.currentTarget.contains(selection.focusNode)) return;
  event.preventDefault();
  event.clipboardData.setData('text/plain', url);
}
