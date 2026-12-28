import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail } from '../define-rule.js';
import { isHidden, isOffScreen, styleValue } from './markup.js';
import { agree, counted } from '../count.js';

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

/** Whether an inline style lays the element over at least half of the screen */
function coversScreen(style: string): boolean {
  const height = /^(\d+)(?:d|s|l)?(?:vh|%)$/.exec(styleValue(style, 'height') || styleValue(style, 'min-height'));
  if (height) return parseInt(height[1], 10) > 50;
  const zero = (name: string) => /^0(?:px)?$/.test(styleValue(style, name));
  return zero('inset') || (zero('top') && zero('bottom'));
}

/** Utility classes (Tailwind, Bootstrap 5) that fix an element over the whole screen */
function fixedByClass(className: string): boolean {
  const names = new Set(className.split(/\s+/));
  if (!names.has('fixed') && !names.has('position-fixed')) return false;
  return names.has('inset-0') || (names.has('top-0') && (names.has('bottom-0') || names.has('h-screen') || names.has('h-full') || names.has('vh-100')));
}

/** Class names that libraries put on a dialog while it is open */
const OPEN_STATE = /(?:^|\s)(?:show|shown|in|open|opened|is-open|is-active|is-visible|modal-open|modal--open|popup-open)(?:\s|$)/i;

/** An inline script that opens a dialog as the page loads, the two within one short handler */
const OPENS_ON_LOAD =
  /(?:DOMContentLoaded|window\.onload|addEventListener\(\s*["']load["']|\)\.ready\(|\$\(\s*(?:function|\(\)\s*=>))[\s\S]{0,300}?\.?\b(?:showModal|showPopup|openPopup|openModal)\s*\(/;

function overlaysIn($: CheerioAPI): { covering: InterstitialIssue[]; named: InterstitialIssue[] } {
  const covering: InterstitialIssue[] = [];
  const named: InterstitialIssue[] = [];

  $('[style*="fixed" i], [class*="fixed"], dialog[open], [aria-modal="true"], [class*="modal" i], [class*="popup" i], [class*="splash" i]').each((_, node) => {
    const el = node as Element;
    const { style = '', class: className = '', id = '' } = el.attribs;
    const names = `${className} ${id}`;
    if (ACCEPTED_NAME.test(names) || isHidden($, el) || isOffScreen($, el)) return;

    const fixed = styleValue(style, 'position').startsWith('fixed');
    const covers = fixed ? coversScreen(style) || fixedByClass(`fixed ${className}`) : fixedByClass(className);
    const element = id ? `${el.name}#${id}` : className ? `${el.name}.${className.trim().split(/\s+/)[0]}` : el.name;
    // An empty layer (a backdrop image, a progress bar's track) hides nothing
    const empty = $(el).text().trim() === '' && $(el).find('img, form, iframe, video').length === 0;
    if (covers) {
      if (!empty) covering.push({ element, type: 'Full-screen fixed element', evidence: (fixed ? style : className).slice(0, 120) });
    } else if (fixed && POPUP_NAME.test(names)) {
      named.push({ element, type: 'Popup/Modal overlay', evidence: `position: fixed on "${names.trim().slice(0, 80)}"` });
    } else if (!empty && el.name === 'dialog') {
      named.push({ element, type: 'Popup/Modal overlay', evidence: '<dialog open>' });
    } else if (!empty && /(?:^|\s)(?:modal|popup|splash)(?:\s|$)/i.test(className) && OPEN_STATE.test(className)) {
      named.push({ element, type: 'Popup/Modal overlay', evidence: `open state in class="${className.slice(0, 80)}"` });
    }
  });

  $('script:not([src])').each((_, el) => {
    // Data, not code: JSON, and a framework's payload that quotes the article's text
    if (/json|template|text\/plain/i.test(el.attribs['type'] ?? '') || /^\s*(?:self|window)\.__\w+/.test($(el).text())) return;
    const opens = OPENS_ON_LOAD.exec($(el).text());
    if (opens) named.push({ element: 'script', type: 'On-load popup', evidence: opens[0].replace(/\s+/g, ' ').slice(-100) });
  });
  return { covering, named };
}

/**
 * Rule: Intrusive Interstitials
 *
 * Finds overlays that cover the page when it opens (Google Search Central,
 * "Avoid intrusive interstitials and dialogs"). Cookie consent, age checks
 * and logins are accepted there and are not flagged.
 *
 * Only what is on the screen by itself counts. An element that its inline
 * style or utility classes fix over the screen fails; a popup that is fixed or
 * open in the markup, or that an inline script opens as the page loads, warns.
 * With a render, the page after its scripts ran is read as well, so a popup
 * that a script inserted is seen. "Exit intent" and `mouseout` handlers are not
 * evidence: most analytics and widget bundles have them, and a phone has no
 * mouse to leave with.
 */
export const interstitialsRule = defineRule({
  id: 'mobile-interstitials',
  name: 'Intrusive Interstitials',
  description: 'Finds overlays that cover the page when it opens on a phone',
  category: 'mobile',
  weight: 10,
  run: (context: AuditContext) => {
    const source = overlaysIn(context.$);
    // The phone's own render when there is one, the desktop render otherwise
    const rendered$ = context.mobile$ ?? context.rendered$;
    const rendered = rendered$ ? overlaysIn(rendered$) : { covering: [], named: [] };
    const merge = (a: InterstitialIssue[], b: InterstitialIssue[]) => [
      ...a,
      ...b.filter((issue) => issue.type !== 'On-load popup' && !a.some((known) => known.element === issue.element)),
    ];
    const covering = merge(source.covering, rendered.covering);
    const named = merge(source.named, rendered.named);

    const issues = [...covering, ...named];
    if (issues.length === 0) {
      return pass('mobile-interstitials', 'No overlay covers the page when it opens', {
        rendered: rendered$ !== undefined,
        ...(!rendered$ && { note: 'Read from the HTML only; rerun with --render to see popups that scripts insert' }),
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
      ? fail('mobile-interstitials', `${counted(covering.length, 'fixed element')} ${agree(covering.length, 'covers', 'cover')} the screen when the page opens`, details)
      : warn('mobile-interstitials', `${counted(named.length, 'popup')} ${agree(named.length, 'is', 'are')} open when the page opens`, details);
  },
});
