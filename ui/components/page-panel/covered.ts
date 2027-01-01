/**
 * The focus beside the open panel. The list stays in use at the panel's left,
 * and what lies wholly under the panel is passed over by Tab: a focus nobody
 * can see is lost. Asked at each step and not kept, because the list is
 * sorted, paged and opened while the panel is there.
 */

const STOPS = 'a[href], button, input, select, textarea, summary, audio[controls], video[controls], iframe, [contenteditable="true"], [tabindex]';

/** So little of a control beside the panel shows nothing of it, px */
const SLIVER = 8;

/** Whether nothing to speak of is outside the box over it */
export function underneath(one: Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>, over: Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>): boolean {
  // The page can be scrolled up and down and the panel stays, so only its sides count
  return over.right > over.left && one.left >= over.left - SLIVER && one.right <= over.right + 1;
}

/** What Tab stops at, in the order of the document */
function stops(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(STOPS)].filter((one) => one.tabIndex >= 0 && !one.matches(':disabled') && !one.closest('[inert]') && one.getClientRects().length > 0 && getComputedStyle(one).visibility !== 'hidden');
}

/** Lets Tab and Shift+Tab pass over what the panel covers; returns the way to stop */
export function passCovered(panel: HTMLElement): () => void {
  let pressed: { back: boolean; x: number; y: number } | null = null;
  const onKey = (event: KeyboardEvent) => {
    pressed = event.key === 'Tab' ? { back: event.shiftKey, x: window.scrollX, y: window.scrollY } : null;
  };
  const hidden = (one: HTMLElement) => !panel.contains(one) && Boolean(one.closest('#screen')) && underneath(one.getBoundingClientRect(), panel.getBoundingClientRect());
  const onFocus = (event: FocusEvent) => {
    const at = event.target;
    if (!pressed || !(at instanceof HTMLElement) || !hidden(at)) return;
    const { back, x, y } = pressed;
    const all = stops();
    const rest = back ? all.slice(0, Math.max(0, all.indexOf(at))).reverse() : all.slice(all.indexOf(at) + 1);
    const next = rest.find((one) => !hidden(one));
    if (!next) return;
    // The list was scrolled to what is passed over
    window.scrollTo({ left: x, top: y, behavior: 'instant' });
    next.focus();
  };
  const onPointer = () => {
    pressed = null;
  };
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('pointerdown', onPointer, true);
  document.addEventListener('focusin', onFocus);
  return () => {
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('pointerdown', onPointer, true);
    document.removeEventListener('focusin', onFocus);
  };
}
