import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail } from '../define-rule.js';
import { inTemplate } from '../../crawler/image-source.js';
import { isHidden, isMovedAwayByOwnRule, isOffScreen, styleValue } from './markup.js';
import { NOT_ON_PAGE, neverDrawn, quoted } from '../a11y/visible-text.js';
import { CLOAK, bodyTextWithout } from '../content/utils/text-extractor.js';
import { agree, counted } from '../count.js';
import { withStreamedParts } from '../../pages/streamed.js';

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

/** Whether the box, or one around it, is marked as the consent banner in an attribute: `<div data-consent-banner="open">` */
const isConsent = ($: CheerioAPI, el: Element): boolean =>
  [el, ...$(el).parentsUntil('body').toArray()].some((box) => Object.keys((box as Element).attribs).some((name) => /^data-.*(?:cookie|consent|gdpr)/i.test(name)));

/** What a control that lets the visitor in says, whole: "I agree", "Accept all", "Kabul ediyorum" */
const AGREES =
  /^(?:(?:yes|evet|ja|oui|s[ií])[\s,.!]+)?(?:(?:i|we)\s+(?:have read and\s+)?)?(?:agree|accept|confirm|consent|acknowledge)(?:\s+(?:all|and (?:continue|proceed|enter|close)|(?:all\s+)?cookies|(?:to\s+)?(?:the\s+)?terms))?$|^allow (?:all )?cookies$|^(?:tümünü |hepsini )?(?:kabul (?:ediyorum|et)|onaylıyorum|onayla)$|^(?:ich )?(?:stimme zu|akzeptiere)$|^(?:alle )?(?:akzeptieren|zustimmen|bestätigen)$|^(?:j['’]accepte|accepter|tout accepter|(?:yo )?acepto|aceptar(?: todo)?|accetto|accetta(?: tutto)?|aceito|aceitar)$/;
/** The answers to a question about age */
const OF_AGE = /^(?:yes|evet|ja|oui|s[ií]|enter|giriş)$|\b(?:18|21)\b/;

const COOKIES = /\bcookies?\b|çerez|\bgdpr\b|\bkvkk\b/i;
const AGE = /\b(?:1[68]|21)\s*(?:\+|years? (?:old|of age|or older)|years?\b|yaş|jahre|ans\b|años|anni)|\b(?:over|under|least|age of)\s+(?:the age of\s+)?(?:1[68]|21)\b/i;
const DISCLAIMER = /disclaimer|haftungsausschluss|rechtliche[rn]? hinweis|sorumluluk redd?i|yasal uyarı|legal[\s_-]notice|terms (?:of use|and conditions)|kullanım (?:koşulları|şartları)|nutzungsbedingungen/i;

/**
 * Whether a window asks for what the law makes the site ask before it shows the
 * page: consent to cookies, the visitor's age, agreement to a disclaimer. Read
 * from what it says, since its class names may be a framework's alone: the
 * subject, and a control that answers it. A disclaimer has to be what the window
 * is called, for an offer has small print too, and one that wants an address or
 * a name typed in is after that.
 */
function asksWhatTheLawWants($: CheerioAPI, el: Element): boolean {
  const box = $(el);
  if (box.find('input[type="email"], input[type="tel"], input[type="text"], input:not([type]), textarea').length > 0) return false;
  const controls = box
    .find('button, a[href], [role="button"], input[type="submit"], input[type="button"]')
    .toArray()
    .map((control) => ($(control).text().trim() || (control.attribs['value'] ?? '')).replace(/\s+/g, ' ').replace(/[\s.!]+$/, '').toLowerCase());
  const agrees = controls.some((name) => AGREES.test(name));
  const text = box.text();
  if (AGE.test(text) && (agrees || controls.some((name) => OF_AGE.test(name) && !name.includes('%'))) && !/%/.test(text)) return true;
  if (!agrees) return false;
  const { id = '', class: className = '', 'aria-label': label = '' } = el.attribs;
  return COOKIES.test(text) || DISCLAIMER.test(`${id} ${className} ${label} ${box.find('h1, h2, h3, h4, h5, h6').text()}`);
}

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

const NOT_TEXT = 'script, style, noscript, template';

/**
 * Whether a box over the screen is the page itself, which scrolls inside it:
 * it holds the main content or the title, and half the text or more, and no
 * main content stands outside it. A window
 * is never that, however little stands behind it.
 */
function holdsThePage($: CheerioAPI, el: Element): boolean {
  const { class: className = '', id = '', role } = el.attribs;
  if (el.name === 'dialog' || role === 'dialog' || role === 'alertdialog' || el.attribs['aria-modal'] === 'true' || POPUP_NAME.test(`${className} ${id}`)) return false;
  if ($(el).find('main, [role="main"], h1').length === 0) return false;
  if ($('main, [role="main"]').toArray().some((main) => main !== el && $(main).closest(el).length === 0)) return false;
  const length = (text: string): number => text.replace(/\s+/g, '').length;
  // Hidden text counts for the page and not for the box
  const box = $(el).clone();
  box.find(`${NOT_TEXT}, ${NOT_ON_PAGE}`).remove();
  return length(box.text()) >= length(bodyTextWithout($, NOT_TEXT)) / 2;
}

/** Class names that libraries put on a dialog while it is open */
const OPEN_STATE = /(?:^|\s)(?:show|shown|in|open|opened|is-open|is-active|is-visible|modal-open|modal--open|popup-open)(?:\s|$)/i;

/** An inline script that opens a dialog as the page loads, the two within one short handler */
const OPENS_ON_LOAD =
  /(?:DOMContentLoaded|window\.onload|addEventListener\(\s*["']load["']|\)\.ready\(|\$\(\s*(?:function|\(\)\s*=>))[\s\S]{0,300}?\.?\b(?:showModal|showPopup|openPopup|openModal)\s*\(/;

/** What OPENS_ON_LOAD starts with */
const ON_LOAD = /^(?:DOMContentLoaded|window\.onload|addEventListener\(\s*["']load["']|\)\.ready\(|\$\()/;

/** A function given a name, or one that waits for something other than the load: what it holds runs later */
const RUNS_LATER = /[\w$]\s*[=:]\s*(?:async\s*)?(?:function\b|\([^()]*\)\s*=>)|\bfunction\s+[\w$]+\s*\(|(?:\.on\(|addEventListener\()\s*["'](?!load\b|DOMContentLoaded\b)[\w-]+["']/g;

/**
 * The script's call that opens a dialog with the page, or null. One that only
 * an address with a certain `#part` reaches is not such a call, nor is one in
 * a function that a click or another script runs.
 */
function opensOnLoad(code: string): string | null {
  const search = new RegExp(OPENS_ON_LOAD.source, 'g');
  for (let found = search.exec(code); found; found = search.exec(code)) {
    const call = found[0];
    const before = code.slice(Math.max(0, found.index - 200), found.index);
    const opener = ON_LOAD.exec(call)![0].length;
    const waits = /\bif\s*\([^{;]*location\.hash/.test(before + call);
    const later = [...call.matchAll(RUNS_LATER)].some(({ index }) => index >= opener && !closes(call.slice(index)));
    if (!waits && !later) return call;
    search.lastIndex = found.index + 1;
  }
  return null;
}

/** Whether the block a piece of code opens first is closed in it */
function closes(code: string): boolean {
  let depth = 0;
  for (const char of code) {
    if (char === '{') depth++;
    else if (char === '}' && --depth === 0) return true;
  }
  return false;
}

/** Closed by the page's own `<style>`, itself or something around it: `#search{display:none}`, a drawer moved off the screen */
const isClosedByCss = ($: CheerioAPI, el: Element): boolean =>
  [el, ...$(el).parents().toArray()].some((node) => neverDrawn($, node) || isMovedAwayByOwnRule($, node));

/** The attributes by which Alpine, Vue and Angular show an element while something is true */
const SHOWN_WHILE = ['x-show', 'v-show', 'v-if', 'ng-show', 'data-ng-show', 'ng-if', 'data-ng-if'];

/**
 * Whether an element starts closed because its framework shows it on a
 * condition that is false at first: `x-show="open"` under
 * `x-data="{ open: false }"`. Where the first value is not in the HTML, a cloak
 * on the element decides, since it is there to keep a closed window from
 * flashing up. A cloak without a condition only waits for the script, and a
 * first value of `true` opens the window with the page.
 */
function startsClosed($: CheerioAPI, el: Element): boolean {
  const around = [el, ...$(el).parents().toArray()] as Element[];
  return around.some((node, at) => {
    const condition = SHOWN_WHILE.map((name) => node.attribs[name]).find((value) => value !== undefined);
    if (condition === undefined) return false;
    const [, not, name] = /^\s*(!?)\s*([\w$]+)\s*$/.exec(condition) ?? [];
    const first = name ? firstValue($, around.slice(at), name) : undefined;
    return first === undefined ? $(node).is(CLOAK) : first === (not === '!');
  });
}

/** The value a component's state gives a name when the page opens, where the HTML says it; the nearest component decides */
function firstValue($: CheerioAPI, around: Element[], name: string): boolean | undefined {
  const own = name.replace(/\$/g, '\\$&');
  const starts = new RegExp(`(?<![\\w$.])["']?${own}["']?\\s*:\\s*(true|false|!0|!1)(?![\\w$])`);
  const opened = new RegExp(`(?<![\\w$])${own}\\s*=\\s*(?:true|!0)(?![\\w$])`);
  for (const { attribs } of around) {
    if (opened.test(attribs['x-init'] ?? attribs['ng-init'] ?? attribs['data-ng-init'] ?? '')) return true;
    const state = attribs['x-data'];
    if (state === undefined) continue;
    // `x-data="promo()"` or `x-data="promo"`: the state is in the script that defines it
    const component = /^\s*([\w$]+)\s*(?:\(|$)/.exec(state)?.[1];
    const texts = component
      ? $('script:not([src])').toArray().map((script) => $(script).text()).filter((code) => code.includes(component)).map((code) => code.slice(code.indexOf(component)))
      : [state];
    for (const text of texts) {
      const value = starts.exec(text)?.[1];
      if (value) return value === 'true' || value === '!0';
    }
  }
  return undefined;
}

/**
 * The overlays a page opens with. `rendered$` is the page after its scripts
 * ran, when `$` is its source: a window that is closed there does not cover
 * the page, whatever the source leaves open for a script to close.
 */
function overlaysIn($: CheerioAPI, isSource: boolean, rendered$?: CheerioAPI): { covering: InterstitialIssue[]; named: InterstitialIssue[] } {
  const covering: InterstitialIssue[] = [];
  const named: InterstitialIssue[] = [];

  $('[style*="fixed" i], [class*="fixed"], dialog[open], [aria-modal="true"], [class*="modal" i], [class*="popup" i], [class*="splash" i]').each((_, node) => {
    const el = node as Element;
    const { style = '', class: className = '', id = '' } = el.attribs;
    const names = `${className} ${id}`;
    if (ACCEPTED_NAME.test(names) || isConsent($, el) || inTemplate(el) || isHidden($, el) || isOffScreen($, el) || isClosedByCss($, el) || asksWhatTheLawWants($, el)) return;
    if (isSource && startsClosed($, el)) return;
    const drawn = rendered$ && id ? rendered$(`[id="${quoted(id)}"]`).get(0) : undefined;
    if (rendered$ && drawn && isHidden(rendered$, drawn)) return;

    const fixed = styleValue(style, 'position').startsWith('fixed');
    const covers = fixed ? coversScreen(style) || fixedByClass(`fixed ${className}`) : fixedByClass(className);
    const element = id ? `${el.name}#${id}` : className ? `${el.name}.${className.trim().split(/\s+/)[0]}` : el.name;
    // An empty layer (a backdrop image, a progress bar's track) hides nothing
    const empty = $(el).text().trim() === '' && $(el).find('img, form, iframe, video').length === 0;
    if (covers) {
      if (!empty && !holdsThePage($, el)) covering.push({ element, type: 'Full-screen fixed element', evidence: (fixed ? style : className).slice(0, 120) });
    } else if (!empty && fixed && POPUP_NAME.test(names)) {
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
    const opens = opensOnLoad($(el).text());
    if (opens) named.push({ element: 'script', type: 'On-load popup', evidence: opens.replace(/\s+/g, ' ').slice(-100) });
  });
  return { covering, named };
}

/**
 * Rule: Intrusive Interstitials
 *
 * Finds overlays that cover the page when it opens (Google Search Central,
 * "Avoid intrusive interstitials and dialogs"). What the law asks for, such as
 * cookie consent, age checks and disclaimers to agree to, and logins are
 * accepted there and are not flagged.
 *
 * Only what is on the screen by itself counts. An element that its inline
 * style or utility classes fix over the screen fails; a popup that is fixed or
 * open in the markup, or that an inline script opens as the page loads, warns.
 * A window whose framework state starts closed is not open, cloaked or not.
 * A box that holds the page itself is its scroller, and a "loading" screen that
 * the HTML's own stream replaces is gone when the page opens.
 * What a `<template>` holds is no part of the page, and a box that the page's
 * own `<style>` takes off the screen is closed.
 * With a render, the page after its scripts ran is read as well, so a popup
 * that a script inserted is seen, and one that a script closed is not. "Exit intent" and `mouseout` handlers are not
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
    // The phone's own render when there is one, the desktop render otherwise
    const rendered$ = context.mobile$ ?? context.rendered$;
    const source = overlaysIn(withStreamedParts(context.$), true, rendered$);
    const rendered = rendered$ ? overlaysIn(rendered$, false) : { covering: [], named: [] };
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
