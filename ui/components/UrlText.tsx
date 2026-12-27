/**
 * An address on one line, and the lists of them. In `UrlList` each address is
 * cut to its column by what tells it from the others there, and takes several
 * lines where nothing that short does, or where the reader asked for whole
 * addresses; the whole of it is shown on hover and to the keyboard, and stays in the text for a screen
 * reader and for find. Copying gives the address itself (`lib/copy-urls.ts`).
 */

import { createPortal } from 'react-dom';
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type HTMLAttributes, type MouseEvent, type ReactNode } from 'react';
import { readableUrl, shortUrls, type ShortUrl, type UrlPiece } from '../lib/url-display.js';

const ListContext = createContext<Map<string, ShortUrl> | null>(null);

/** Letters read from right to left: each part of the address keeps its place, and its letters their direction */
const RIGHT_TO_LEFT = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/;
const directed = (text: string): ReactNode => (RIGHT_TO_LEFT.test(text) ? text.split(/([/?&=#]+)/).map((part, i) => (i % 2 ? part : <bdi key={i}>{part}</bdi>)) : text);

const Piece = ({ text, cut }: UrlPiece) =>
  cut ? (
    <span className="url-cut">
      <span className="sr-only">{text}</span>
    </span>
  ) : (
    <span>{directed(text)}</span>
  );

export function UrlText({ url, withHost = false }: { url: string; /** Outside a `UrlList`: the host is part of what is shown */ withHost?: boolean | string }) {
  const listed = useContext(ListContext)?.get(url);
  const { origin, pieces, host, wraps } = listed ?? shortUrls([url], null, withHost).get(url)!;
  const [first, ...rest] = pieces as [UrlPiece, ...UrlPiece[]];
  const named = Math.min(host, first.text.length);
  return (
    <span className={wraps ? 'url-text is-whole' : 'url-text'} data-url={url}>
      {origin && <span className="sr-only">{origin}</span>}
      {named > 0 && <span className="text-[var(--color-text-muted)]">{first.text.slice(0, named)}</span>}
      {(first.cut || first.text.length > named) && <Piece text={first.text.slice(named)} cut={first.cut} />}
      {rest.map((piece, i) => (
        <Piece key={i} {...piece} />
      ))}
    </span>
  );
}

/** An address in a sentence or a cell that wraps: spelled out, and copied as it is */
export const UrlWords = ({ url }: { url: string }) => (
  <span data-url={url} title={readableUrl(url) === url ? undefined : url}>
    {directed(readableUrl(url))}
  </span>
);

/** An address alone on a line that shrinks: its start and its last part, whatever the width */
export function UrlEnds({ url }: { url: string }) {
  const text = readableUrl(url);
  const letters = Array.from(text);
  const cut = letters.length > 40 ? letters.length - 18 : letters.length;
  return (
    <span className="url-ends" data-url={url}>
      <span>{directed(letters.slice(0, cut).join(''))}</span>
      {cut < letters.length && <span>{directed(letters.slice(cut).join(''))}</span>}
    </span>
  );
}

/** Cells of the column its addresses are in: how many letters fit on their line */
function useFit(box: React.RefObject<HTMLElement | null>, key: string): number | null {
  const [fit, setFit] = useState<number | null>(null);
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const measure = () => {
      const line = element.querySelector<HTMLElement>('.url-text');
      if (!line || line.clientWidth === 0) return;
      const pen = document.createElement('canvas').getContext('2d');
      if (pen) pen.font = getComputedStyle(line).font;
      const cell = pen ? pen.measureText('0'.repeat(50)).width / 50 : 7.2;
      setFit(Math.floor(line.clientWidth / (cell || 7.2)));
    };
    measure();
    const size = new ResizeObserver(measure);
    size.observe(element);
    // The font of the app can come after the first drawing
    void document.fonts?.ready.then(measure);
    return () => size.disconnect();
  }, [box, key]);
  return fit;
}

interface Tip {
  url: string;
  left: number;
  top?: number;
  bottom?: number;
}

/** What is around the addresses of one list. All of `urls` are told apart; a `UrlText` within shows one of them. */
export function UrlList({ urls, withHost = false, whole = false, children, boxRef, className = '', ...box }: { urls: readonly string[]; /** They are of several hosts, so a path alone does not say the page. A host given here is the one not to repeat. */ withHost?: boolean | string; /** Cut none of them: each takes as many lines as it needs */ whole?: boolean; boxRef?: React.RefObject<HTMLDivElement | null> } & HTMLAttributes<HTMLDivElement>) {
  const own = useRef<HTMLDivElement>(null);
  const ref = boxRef ?? own;
  const key = urls.join('\n');
  const fit = useFit(ref, key);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` says what is in `urls`, a new array on every render
  const shown = useMemo(() => shortUrls(urls, whole ? null : fit, withHost), [key, whole ? null : fit, withHost]);

  const [tip, setTip] = useState<Tip | null>(null);
  const timer = useRef(0);
  const over = useRef<Element | null>(null);
  const hide = () => {
    window.clearTimeout(timer.current);
    over.current = null;
    setTip(null);
  };
  const show = (line: HTMLElement, wait: number) => {
    if (over.current === line) return;
    over.current = line;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      const place = line.getBoundingClientRect();
      const left = Math.max(8, Math.min(place.left, window.innerWidth - 328));
      // Above the line where the window ends below it
      const low = place.bottom + 90 > window.innerHeight;
      setTip({ url: line.dataset.url!, left, ...(low ? { bottom: window.innerHeight - place.top + 6 } : { top: place.bottom + 6 }) });
    }, wait);
  };
  const lineAt = (target: EventTarget) => (target as Element).closest<HTMLElement>('.url-text');
  const onOver = (event: MouseEvent) => {
    const line = lineAt(event.target);
    if (line) show(line, 350);
    else if (over.current) hide();
  };
  const onFocus = (event: FocusEvent<HTMLElement>) => {
    // A press gives focus too; only the keyboard's needs the address said
    const line = event.target.matches('a:focus-visible') && event.target.querySelector<HTMLElement>('.url-text');
    if (line) show(line, 0);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: `hide` is made on every render and only reads refs and a setter
  useEffect(() => {
    if (!tip) return;
    window.addEventListener('scroll', hide, { passive: true, capture: true });
    return () => window.removeEventListener('scroll', hide, { capture: true });
  }, [tip]);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const spelled = tip && readableUrl(tip.url);
  return (
    <ListContext.Provider value={shown}>
      <div {...box} className={whole ? `urls-whole ${className}` : className || undefined} ref={ref} onMouseOver={onOver} onMouseLeave={hide} onFocus={onFocus} onBlur={hide}>
        {children}
        {tip &&
          createPortal(
            <div className="url-tip" role="tooltip" style={{ left: tip.left, top: tip.top, bottom: tip.bottom }}>
              {directed(spelled!)}
              {spelled !== tip.url && <span className="block text-[var(--color-text-muted)]">{tip.url}</span>}
            </div>,
            document.body
          )}
      </div>
    </ListContext.Provider>
  );
}
