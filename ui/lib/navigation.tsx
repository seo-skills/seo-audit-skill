/**
 * What the browser does for a page load and a component router does not:
 *
 * - Back and Forward return to the place that was left, once the data that
 *   makes the page tall enough has arrived;
 * - a new screen starts at its top, with focus on its main heading, so a
 *   keyboard or screen reader user starts at the content and not at "Skip to
 *   content" again;
 * - each screen has its own title.
 *
 * `<RouteEffects>` sits once inside the router. A navigation that only changes
 * what a screen shows (a filter, an opened row) either replaces the entry or
 * carries `STAY` as its state; both leave the scroll and the focus alone.
 */

import { useEffect, useLayoutEffect, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';
import { entryName, keepEntries, readEntry, writeEntry, type Mark } from './entry-store.js';
import { pageTitle } from './page-title.js';

/** State of a pushed navigation that stays on the same screen: `<Link state={STAY}>` */
export const STAY = { stay: true } as const;

/** Data that has not come by then is not waited for, and the place returned to is not held any longer */
const GIVE_UP_MS = 4000;

const main = () => document.getElementById('main');
const heading = () => main()?.querySelector<HTMLElement>('h1') ?? null;

/** An element said in a way that finds it again after the screen was rebuilt */
function describe(element: Element | null): string | undefined {
  const target = element?.closest<HTMLElement>('a[href], button[id], input[id]');
  if (!target || !main()?.contains(target)) return undefined;
  if (target.id) return `#${CSS.escape(target.id)}`;
  const href = target.getAttribute('href');
  return href ? `a[href="${CSS.escape(href)}"]` : undefined;
}

/** Stays where it is in the window however far the page is scrolled, so it does not tell where the page is */
function floats(element: Element): boolean {
  for (let one: Element | null = element; one && one !== main(); one = one.parentElement) if (/fixed|sticky/.test(getComputedStyle(one).position)) return true;
  return false;
}

/** What a place can be held by: a heading or a button says what it is with its words, where it has no id */
const HOLDS = 'a[href], button, input[id], summary, h2, h3';

const wordsOf = (element: Element): Pick<Mark, 'at' | 'text'> => ({ at: element.localName, text: element.textContent ?? '' });

const found = ({ at, text }: Pick<Mark, 'at' | 'text'>): Element[] => [...(main()?.querySelectorAll(at) ?? [])].filter((one) => text === undefined || one.textContent === text);

/**
 * What the place is held by when the reader comes back: what was pressed, or stands nearest to it. When nothing on the
 * screen was, the first thing under the app bar: what the bar covers nobody was looking at, and what comes in late may
 * come in between the two.
 */
function markNow(pressed: Element | null): Mark | undefined {
  const bar = document.querySelector('.toolbar')?.getBoundingClientRect().bottom ?? 0;
  const place = pressed && main()?.contains(pressed) && !floats(pressed) ? pressed.getBoundingClientRect() : null;
  // Pressed by a script or an assistive tool, it can be far outside the window
  const near = place && place.bottom > bar && place.top < window.innerHeight ? place.top : null;
  const seen: Array<{ element: Element; top: number; far: number }> = [];
  for (const element of main()?.querySelectorAll(HOLDS) ?? []) {
    const { top, bottom, height } = element.getBoundingClientRect();
    if (height === 0 || bottom <= 0 || top >= window.innerHeight) continue;
    seen.push({ element, top, far: near !== null ? Math.abs(top - near) : top >= bar ? top - bar : window.innerHeight + bar - top });
  }
  seen.sort((a, b) => a.far - b.far);
  for (const { element, top } of seen) {
    const at = describe(element);
    const mark = at ? { at } : wordsOf(element);
    // Two of one address or one text cannot be told apart later
    if (found(mark).length === 1 && !floats(element)) return { ...mark, top };
  }
  return undefined;
}

/** How far to scroll so that a mark is where it was; null while it is not on the screen */
function scrollOf(mark: Mark | undefined): number | null {
  const rect = mark && found(mark)[0]?.getBoundingClientRect();
  return rect && rect.height > 0 ? window.scrollY + rect.top - mark.top : null;
}

function focusHeading(): boolean {
  const target = heading();
  if (!target) return false;
  if (!target.hasAttribute('tabindex')) target.tabIndex = -1;
  target.focus({ preventScroll: true });
  return true;
}

/** Puts an element under the app bar in view and gives it focus */
export function jumpTo(target: string | HTMLElement | null, options: { block?: ScrollLogicalPosition; smooth?: boolean } = {}): boolean {
  const element = typeof target === 'string' ? document.getElementById(target) : target;
  if (!element) return false;
  const still = options.smooth === false || (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);
  element.scrollIntoView({ block: options.block ?? 'start', behavior: still ? 'instant' : 'smooth' });
  if (!element.matches('a[href], button, input, select, textarea, [tabindex]')) element.tabIndex = -1;
  element.focus({ preventScroll: true });
  return true;
}

export function RouteEffects() {
  const { key, pathname, search, hash, state } = useLocation();
  const type = useNavigationType();
  const entry = entryName(key, pathname);
  const now = useRef(entry);
  const seen = useRef<{ entry: string; pathname: string } | null>(null);
  /** While the old place is being returned to, the scroll is ours and not the reader's */
  const returning = useRef(false);
  const turn = useRef(0);

  // A layout effect, because a child's runs before its parent's: `popstate` is heard here before the router hears it and
  // puts another screen in place. Asking for the capture phase is no help: on `window` Chrome calls in the order of asking.
  useLayoutEffect(() => {
    const before = window.history.scrollRestoration;
    window.history.scrollRestoration = 'manual';
    const onScroll = () => {
      if (!returning.current) writeEntry(now.current, { scroll: window.scrollY, mark: undefined });
    };
    /** Before anything that can leave the screen, while it is still there to be measured */
    const onLeave = (event: Event) => {
      // At its top there is nothing to find again
      if (!returning.current && window.scrollY > 0) writeEntry(now.current, { scroll: window.scrollY, mark: markNow(event.type === 'click' ? (event.target as Element) : null) });
    };
    const onFocus = (event: Event) => {
      const focus = describe(event.target as Element);
      if (focus) writeEntry(now.current, { focus });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    document.addEventListener('focusin', onFocus);
    // Safari does not focus a link that is clicked
    document.addEventListener('click', onFocus, true);
    document.addEventListener('click', onLeave, true);
    window.addEventListener('popstate', onLeave);
    window.addEventListener('pagehide', onLeave);
    window.addEventListener('pagehide', keepEntries);
    return () => {
      window.history.scrollRestoration = before;
      window.removeEventListener('scroll', onScroll);
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('click', onFocus, true);
      document.removeEventListener('click', onLeave, true);
      window.removeEventListener('popstate', onLeave);
      window.removeEventListener('pagehide', onLeave);
      window.removeEventListener('pagehide', keepEntries);
    };
  }, []);

  useLayoutEffect(() => {
    const last = seen.current;
    // React runs an effect twice in development; the second is not a navigation
    if (last?.entry === entry) return;
    seen.current = { entry, pathname };
    now.current = entry;

    const stays = (state as { stay?: boolean } | null)?.stay === true;
    if (last && type !== 'POP' && last.pathname === pathname && (type === 'REPLACE' || stays)) {
      const { scroll, focus } = readEntry(last.entry);
      writeEntry(entry, { scroll, focus });
      return;
    }

    const saved = type === 'POP' ? readEntry(entry) : {};
    const wanted = saved.scroll ?? 0;
    // A link to a place on the screen is the screen's own to follow, unless the reader had moved on
    const placed = hash !== '' && saved.scroll === undefined;
    // Not on the first load: the browser puts focus at the top of the document, where it belongs
    let focusing = last !== null && !placed && !main()?.contains(document.activeElement);
    let scrolling = !placed && (type !== 'POP' || wanted > 0 || last !== null);
    // The page is tall enough before it is whole: what is read apart, such as the comparison over the fix queue, still
    // comes in above the place, or had not come yet when it was left. So what the reader was looking at is held where it
    // was, and the scroll only until that is there; the browser's own keeping of what is on the screen would be a second hand.
    const holding = scrolling && wanted > 0;
    if (holding) document.documentElement.style.overflowAnchor = 'none';
    /** Where the last step put the page: a scroll to anywhere else is the reader's */
    let put: number | null = null;
    returning.current = scrolling;
    const mine = ++turn.current;

    const step = () => {
      // Something on the new screen took the focus itself, as the page panel does
      if (focusing && main()?.contains(document.activeElement)) focusing = false;
      if (scrolling) {
        const room = document.documentElement.scrollHeight - window.innerHeight;
        const top = (wanted > 0 ? scrollOf(saved.mark) : null) ?? wanted;
        put = Math.min(Math.max(0, top), Math.max(0, room));
        window.scrollTo({ top: put, behavior: 'instant' });
        // Whole device pixels, which the number asked for need not be
        put = window.scrollY;
        if (room >= wanted && !holding) scrolling = false;
      }
      if (focusing) {
        const old = saved.focus ? main()?.querySelector<HTMLElement>(saved.focus) : null;
        // The heading waits for the row that was left, which may still be loading
        if (old) {
          old.focus({ preventScroll: true });
          focusing = false;
        } else if (!saved.focus && focusHeading()) focusing = false;
      }
      if (!scrolling && !focusing) stop();
    };
    const stop = () => {
      changes.disconnect();
      size.disconnect();
      window.clearTimeout(timer);
      for (const kind of ['wheel', 'touchstart', 'keydown', 'pointerdown']) window.removeEventListener(kind, taken);
      window.removeEventListener('scroll', moved);
      if (holding) document.documentElement.style.overflowAnchor = '';
      // The scroll event of the last step comes after this
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (turn.current === mine) returning.current = false;
        })
      );
    };
    /** The reader acted first: the page is theirs */
    const taken = () => {
      scrolling = false;
      focusing = false;
      stop();
    };
    /** A scroll with no key, wheel or press before it: the browser's own find, or an assistive tool */
    const moved = () => {
      const room = document.documentElement.scrollHeight - window.innerHeight;
      // A page that got shorter is scrolled back by the browser, not by the reader
      if (put === null || Math.abs(window.scrollY - Math.min(put, Math.max(0, room))) < 2) return;
      taken();
      returning.current = false;
      writeEntry(entry, { scroll: window.scrollY, mark: undefined });
    };
    const changes = new MutationObserver(step);
    const size = new ResizeObserver(step);
    const timer = window.setTimeout(() => {
      if (focusing && !main()?.contains(document.activeElement)) focusHeading();
      stop();
    }, GIVE_UP_MS);
    for (const kind of ['wheel', 'touchstart', 'keydown', 'pointerdown']) window.addEventListener(kind, taken, { passive: true });
    if (holding) window.addEventListener('scroll', moved, { passive: true });
    changes.observe(main() ?? document.body, { childList: true, subtree: true });
    size.observe(document.body);
    step();
    return stop;
  }, [entry, pathname, type, state, hash]);

  useEffect(() => {
    const name = () => {
      const h1 = heading();
      document.title = pageTitle(pathname, search, h1?.dataset.title ?? h1?.textContent ?? null);
    };
    name();
    const watch = new MutationObserver(name);
    watch.observe(main() ?? document.body, { childList: true, subtree: true, characterData: true, attributeFilter: ['data-title'] });
    return () => watch.disconnect();
  }, [pathname, search]);

  return null;
}
