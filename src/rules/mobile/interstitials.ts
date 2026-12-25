import type { Element } from 'domhandler';
import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail } from '../define-rule.js';

interface InterstitialIssue {
  /** Element description */
  element: string;
  /** Type of interstitial detected */
  type: string;
  /** Evidence for detection */
  evidence: string;
}

const POPUP_NAME = /popup|modal|overlay|lightbox|interstitial|newsletter|subscribe|exit-intent|welcome-mat|splash/i;

/** Dialogs Google's guidance accepts, and page furniture that is fixed on purpose */
const ACCEPTED_NAME = /cookie|consent|gdpr|privacy|age-verification|age-gate|login|auth|\bnav|navbar|header|\bmenu/i;

const property = (style: string, name: string): string =>
  new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]+)`, 'i').exec(style)?.[1].trim().toLowerCase() ?? '';

/** Hidden by its own markup: a popup in the HTML is usually closed until a script opens it */
function isHidden(el: Element): boolean {
  const { style = '', class: className = '' } = el.attribs;
  return (
    'hidden' in el.attribs ||
    'inert' in el.attribs ||
    el.attribs['aria-hidden'] === 'true' ||
    (el.name === 'dialog' && !('open' in el.attribs)) ||
    property(style, 'display') === 'none' ||
    property(style, 'visibility') === 'hidden' ||
    /^0(?:\.0+)?$/.test(property(style, 'opacity')) ||
    property(style, 'pointer-events') === 'none' ||
    /(?:^|\s)(?:hidden|invisible|opacity-0|pointer-events-none|d-none)(?:\s|$)/.test(className)
  );
}

/** Whether an inline style lays the element over at least half of the screen */
function coversScreen(style: string): boolean {
  const height = /^(\d+)(?:d|s|l)?(?:vh|%)$/.exec(property(style, 'height') || property(style, 'min-height'));
  if (height) return parseInt(height[1], 10) > 50;
  const zero = (name: string) => /^0(?:px)?$/.test(property(style, name));
  return zero('inset') || (zero('top') && zero('bottom'));
}

/**
 * Rule: Intrusive Interstitials
 *
 * Finds overlays that cover the page when it opens (Google Search Central,
 * "Avoid intrusive interstitials and dialogs"). Cookie consent, age checks
 * and logins are accepted there and are not flagged.
 *
 * Read from the HTML, so only markup that is on the screen by itself counts:
 * an element fixed by its inline style that covers the screen fails, and a
 * visible fixed element named like a popup warns. A script that can open a
 * popup is not evidence of one: "exit intent" and `mouseout` handlers are in
 * most analytics and widget bundles, and a phone has no mouse to leave with.
 */
export const interstitialsRule = defineRule({
  id: 'mobile-interstitials',
  name: 'Intrusive Interstitials',
  description: 'Finds overlays in the HTML that cover the page when it opens on a phone',
  category: 'mobile',
  weight: 10,
  run: (context: AuditContext) => {
    const { $ } = context;
    const covering: InterstitialIssue[] = [];
    const named: InterstitialIssue[] = [];

    $('[style*="fixed" i]').each((_, node) => {
      const el = node as Element;
      const { style = '', class: className = '', id = '' } = el.attribs;
      const names = `${className} ${id}`;
      if (!property(style, 'position').startsWith('fixed')) return;
      if (ACCEPTED_NAME.test(names)) return;
      if (isHidden(el) || $(el).parents().toArray().some((parent) => isHidden(parent as Element))) return;

      const element = id ? `${el.name}#${id}` : className ? `${el.name}.${className.trim().split(/\s+/)[0]}` : el.name;
      if (coversScreen(style)) {
        // An empty layer (a backdrop image, a progress bar's track) hides nothing
        if ($(el).text().trim() === '' && $(el).find('img, form, iframe, video').length === 0) return;
        covering.push({ element, type: 'Full-screen fixed element', evidence: style.slice(0, 120) });
      } else if (POPUP_NAME.test(names)) {
        named.push({ element, type: 'Popup/Modal overlay', evidence: `position: fixed on "${names.trim().slice(0, 80)}"` });
      }
    });

    const issues = [...covering, ...named];
    if (issues.length === 0) {
      return pass('mobile-interstitials', 'No overlay in the HTML covers the page when it opens', {
        note: 'Read from the HTML only; a popup that a script inserts is not seen',
      });
    }

    const details = {
      issues: issues.slice(0, 10),
      totalIssues: issues.length,
      criticalCount: covering.length,
      recommendation: 'Do not cover the main content when a page opens on a phone; use a compact banner instead.',
      googleGuideline: 'https://developers.google.com/search/docs/appearance/avoid-intrusive-interstitials',
    };
    return covering.length > 0
      ? fail('mobile-interstitials', `${covering.length} fixed element(s) cover the screen when the page opens`, details)
      : warn('mobile-interstitials', `${named.length} popup(s) are open in the page's HTML`, details);
  },
});
