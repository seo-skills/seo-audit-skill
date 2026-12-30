import type { CheerioAPI } from 'cheerio';
import { isTag, type AnyNode, type Element } from 'domhandler';
import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { oncePerDocument } from '../../pages/page-document.js';
import { agree, counted } from '../count.js';
import { inCodeBoxes } from './utils/code-boxes.js';
import { PANEL } from './utils/text-extractor.js';

/**
 * Inline styles that remove text from view. Stylesheets are not fetched.
 * `opacity: 0` alone is none of them: it is how an element a script fades in
 * starts, whatever library does it. A property of the site's own is none
 * either: `--card-display: none` hides nothing by itself.
 */
const REMOVED = /(?<![\w-])(?:display\s*:\s*none|visibility\s*:\s*hidden|text-indent\s*:\s*-\d{3,}px)/i;
const NO_SIZE = /(?<![\w-])font-size\s*:\s*0(?![.\d])/i;
/** A size of its own: a share of the parent's (`em`, `%`) is nothing where the parent has none */
const OWN_SIZE = /font-size\s*:\s*(?!0(?![.\d]))(?:[\d.]+(?:px|pt|pc|rem|v[wh]|vmin|vmax|cm|mm|in)|(?:x{0,3}-)?(?:small|large)\b|medium|calc|clamp|min|max)|(?:^|;)\s*font\s*:[^;]*\d(?:px|pt|rem)/i;

const styleOf = (el: AnyNode): string => ('attribs' in el && el.attribs['style']) || '';

/** Screen-reader utilities and UI that is hidden on purpose. */
const EXEMPT =
  /(?:^|\s)(?:sr-only|visually-hidden|screen-reader-text|screen-reader-only|visuallyhidden)(?:\s|$)|cookie|consent|gdpr|banner|modal|dialog|popup|drawer|offcanvas|submenu/i;

/** Ignore short labels. Cloaking that matters is a block of text. */
const MIN_CHARS = 80;

const SAMPLE_LIMIT = 3;

/** Text no reader is meant to miss: a script, and code whose viewer shows one file at a time */
const NOT_COPY = 'script, style, noscript, template, textarea, pre, code';

/** The choices of a filter or a form: a button opens them, and none is writing */
const CHOICES = 'select, option, datalist, button, label:has(input), label:has(select)';

/** A box that calls itself a menu: `mobile-nav`, `mainMenu` */
const NAMES_MENU = /(?:^|[\s_-])(?:nav|navbar|navigation|menu|menü)(?=$|[\s_-])/i;
const namesMenu = ({ attribs }: Element): boolean =>
  NAMES_MENU.test(`${attribs['class'] ?? ''} ${attribs['id'] ?? ''}`.replace(/([a-z])([A-Z])/g, '$1-$2'));

/**
 * A closed panel of the menu: links in the site's header, or in a box named for
 * a menu or around a `<nav>` and its button, which a phone's often is, outside it. Words that are no links are
 * still reported.
 */
function isMenuPanel($: CheerioAPI, el: Element): boolean {
  if ($(el).closest('header, [role="banner"]').length === 0 && !namesMenu(el) && $(el).has('nav, [role="navigation"]').has('button').length === 0) return false;
  if ($(el).closest('main, [role="main"], article').length > 0) return false;
  // The template of its headlines is no text
  const node = $(el).clone();
  node.find(NOT_COPY).remove();
  const words = (text: string): number => text.split(/\s+/).filter(Boolean).length;
  const items = 'nav, a, h1, h2, h3, h4, h5, h6, button';
  const headingsAndLinks = node.find(items).filter((_, item) => $(item).parentsUntil(node, items).length === 0);
  const named = headingsAndLinks.toArray().reduce((total, item) => total + words($(item).text()), 0);
  return node.find('nav, a[href]').length >= 1 && named >= words(node.text()) * 0.8;
}

/** Data a script reads from the page, such as the order a tracker reports: no words for anyone */
function isData(text: string): boolean {
  if (!/^[{[]/.test(text)) return false;
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/** The classes a style in `<noscript>` puts in view: where scripts run, a script does the same */
const shownWithoutScripts = oncePerDocument(($: CheerioAPI): readonly string[] =>
  $('noscript')
    .toArray()
    .flatMap((el) => [...($(el).html() ?? '').matchAll(/([^{}]+)\{[^{}]*(?<![\w-])(?:display\s*:(?!\s*none)|visibility\s*:\s*visible)[^{}]*\}/gi)])
    .flatMap(([, selectors]) => [...selectors!.matchAll(/\.([\w-]+)\s*(?=,|$)/g)].map(([, name]) => name!))
);

/** The whole of a title the page shows, cut short where it is long: "World health statistics 2026: monitoring..." beside its full wording */
function isFullTitle($: CheerioAPI, el: Element, text: string): boolean {
  return $(el)
    .siblings()
    .toArray()
    .some((shown) => {
      if (REMOVED.test(styleOf(shown)) || NO_SIZE.test(styleOf(shown))) return false;
      const start = $(shown).text().replace(/\s+/g, ' ').trim();
      return start === text || (/(?:\.\.\.|…)$/.test(start) && start.length >= 20 && text.startsWith(start.replace(/[\s.…]+$/, '')));
    });
}

/** What an inline script does to an element to show it or to write its text. Setting `display` to "none" is neither, nor is reading the text */
const SHOWS = String.raw`\s*\??\.\s*(?:${[
  String.raw`style\.(?:display|visibility)\s*=(?!=|\s*["'](?:none|hidden))`,
  String.raw`hidden\s*=(?!=|\s*true)`,
  String.raw`classList\.|className\s*=(?!=)`,
  String.raw`(?:innerHTML|innerText|textContent)\s*\+?=(?!=)`,
  String.raw`(?:html|text)\((?!\s*\))`,
  String.raw`(?:show|toggle|toggleClass|addClass|removeClass|fadeIn|fadeToggle|slideDown|slideToggle)\(`,
].join('|')})`;
/** How far after `more = document.getElementById('more')` its use is looked for: minified code reuses short names */
const NEAR = 3000;

/** Attributes by which a control names what it opens */
const OPENS = ['aria-controls', 'data-target', 'data-bs-target', 'popovertarget', 'commandfor'];
const CONTROLS = [...OPENS.map((name) => `[${name}]`), '[data-toggle][href]', '[data-bs-toggle][href]'].join(', ');
const HANDLERS = '[onclick], [onchange], [oninput], [onkeydown], [onkeyup], [onsubmit], [onmouseover], [onmouseenter], [onfocus], [ontoggle]';
const NEXT_ELEMENT = /nextElementSibling|nextSibling|\.next\(/;
/** `getElementById('more')`, `querySelector('#more')`, `$('#more')` */
const LOOKUP = /(?:getElementById\(\s*["'`]|(?:querySelector|\$|jQuery)\(\s*["'`]#)([^"'`\s]+)["'`]\s*\)/g;

const handlersOf = (control: Element): string =>
  Object.entries(control.attribs).filter(([name]) => name.startsWith('on')).map(([, code]) => code).join(';');

/** Sets an element in view, or in and out of it, by its style */
const SETS_IN_VIEW = /\.style\.(?:display|visibility)\s*=\s*["'`](?!none|hidden)|\.(?:slideToggle|slideDown|fadeToggle|fadeIn|toggle|show)\(/;

/** The inline scripts that show what comes after the element clicked */
const openersOfNext = oncePerDocument(($: CheerioAPI): readonly string[] =>
  $('script:not([src])').toArray().map((el) => $(el).text()).filter((code) => NEXT_ELEMENT.test(code) && SETS_IN_VIEW.test(code))
);

/** Whether an inline script names a class of this element, and near it shows the element that follows */
function opensNext($: CheerioAPI, el: Element): boolean {
  const classes = (el.attribs['class'] ?? '').split(/\s+/).filter(Boolean);
  if (classes.length === 0) return false;
  return openersOfNext($).some((code) =>
    [...code.matchAll(/["'`]\.?([\w-]+)["'`]/g)].some((found) => {
      if (!classes.includes(found[1]!)) return false;
      const rest = code.slice(found.index, found.index + NEAR);
      const next = rest.search(NEXT_ELEMENT);
      return next !== -1 && SETS_IN_VIEW.test(rest.slice(next));
    })
  );
}

/** The ids the page's controls name, each with those controls, and the ids its inline scripts show or write into */
const openedIds = oncePerDocument(($: CheerioAPI): { byControl: ReadonlyMap<string, Element[]>; byScript: ReadonlySet<string> } => {
  const byControl = new Map<string, Element[]>();
  const add = (id: string, control: Element): void => {
    const known = byControl.get(id);
    if (known) known.push(control);
    else byControl.set(id, [control]);
  };
  for (const control of $(CONTROLS).toArray() as Element[]) {
    const { attribs } = control;
    const targets = OPENS.flatMap((name) => (attribs[name] ?? '').split(/\s+/));
    if ('data-toggle' in attribs || 'data-bs-toggle' in attribs) targets.push(attribs['href'] ?? '');
    for (const target of targets) add(target.replace(/^#/, ''), control);
  }
  for (const control of $(HANDLERS).toArray() as Element[]) {
    for (const [, id] of handlersOf(control).matchAll(/["'`]#?([^"'`]+)["'`]/g)) add(id!, control);
  }

  const byScript = new Set<string>();
  const usedAtOnce = new RegExp(`^${SHOWS}`);
  for (const script of $('script:not([src])').toArray()) {
    const code = $(script).text();
    for (const found of code.matchAll(LOOKUP)) {
      if (byScript.has(found[1]!)) continue;
      const rest = code.slice(found.index + found[0].length, found.index + NEAR);
      // Or kept in a variable first
      const kept = /([\w$]{1,80})\s*=\s*(?:document\s*\.\s*)?$/.exec(code.slice(Math.max(0, found.index - 120), found.index))?.[1];
      if (usedAtOnce.test(rest) || (kept && new RegExp(`(?<![\\w$.])${kept.replace(/\$/g, '\\$&')}${SHOWS}`).test(rest))) byScript.add(found[1]!);
    }
  }
  return { byControl, byScript };
});

/**
 * Whether the page itself shows this text to a visitor who asks for it: it is
 * a `popover`, which a browser opens on request alone; a
 * control names the element's id or, written just before it, acts on what
 * comes next; or an inline script finds the element by its id and shows it or
 * writes into it. A script that only mentions the id is not enough: a
 * framework's page data repeats the whole markup.
 */
function isShownOnDemand($: CheerioAPI, el: Element): boolean {
  if (el.attribs['popover'] !== undefined) return true;
  let before = el.prev;
  while (before && !isTag(before)) before = before.prev;
  if (before && (NEXT_ELEMENT.test(handlersOf(before)) || opensNext($, before))) return true;
  const id = el.attribs['id']?.trim();
  if (!id) return false;
  const { byControl, byScript } = openedIds($);
  // A button inside the hidden text can close it, not open it
  const isInside = (control: Element): boolean => {
    let at: AnyNode | null = control;
    while (at && at !== el) at = at.parent;
    return at !== null;
  };
  return byScript.has(id) || (byControl.get(id) ?? []).some((control) => !isInside(control));
}

/** The attributes by which Alpine, Vue and Angular show an element while something is true */
const SHOWN_WHILE = ['x-show', 'v-show', 'ng-show', 'data-ng-show'];
/** The attributes by which their controls act: `@click`, `x-on:click`, `v-on:change`, `ng-click`, `x-model` */
const ACTS = /^(?:@|x-on:|v-on:|ng-(?:click|change|submit|mouse|focus|key)|data-ng-(?:click|change)|x-model|v-model|(?:data-)?ng-model$)/;
/** Words of an expression that are the language's own */
const NOT_STATE = new Set(['true', 'false', 'null', 'undefined', 'typeof', 'this', 'length']);

/** Attributes that hold an expression, beside those: `:class`, `x-bind:class`, `ng-class` */
const EXPRESSION = /^(?::|x-|v-|(?:data-)?ng-)/;

/** The page's controls, each with the names its expressions speak of: `:class="{ active: sort === 'title' }"` beside its `@click` */
const frameworkControls = oncePerDocument(($: CheerioAPI): ReadonlyArray<{ control: Element; names: ReadonlySet<string> }> =>
  ($('*').toArray() as Element[])
    .filter(({ attribs }) => Object.keys(attribs).some((name) => ACTS.test(name)))
    .map((control) => ({ control, names: new Set(Object.entries(control.attribs).flatMap(([name, value]) => (ACTS.test(name) || EXPRESSION.test(name) ? stateNames(value) : []))) }))
);

/** The names an expression reads, its strings left out: `sort` in `sort === 'title'` */
const stateNames = (expression: string): string[] =>
  (expression.replace(/'[^']*'|"[^"]*"|`[^`]*`/g, ' ').match(/(?<![\w$.])[A-Za-z_$][\w$]*/g) ?? []).filter((name) => !NOT_STATE.has(name));

/**
 * Whether a framework shows the element once a control is used: it has a
 * condition, `x-show="sort === 'title'"`, and a control outside it, in the
 * same component where Alpine marks one, speaks of the same name. A condition nothing on the page can change shows nothing.
 */
function isShownByFramework($: CheerioAPI, el: Element): boolean {
  const names = SHOWN_WHILE.flatMap((name) => stateNames(el.attribs[name] ?? ''));
  if (names.length === 0) return false;
  const components = el.attribs['x-show'] !== undefined && !names.includes('$store') ? $(el).parents('[x-data]').toArray() : undefined;
  return frameworkControls($).some(
    ({ control, names: spoken }) =>
      names.some((name) => spoken.has(name)) &&
      $(control).closest(el).length === 0 &&
      (!components || components.some((component) => $(control).closest(component).length > 0))
  );
}

/** The tags of an element's children, a run of the same one counted once: a heading and paragraphs are `h2 p` */
const outline = ($: CheerioAPI, el: Element): string => {
  const tags = $(el).children().toArray().map((child) => child.name);
  return tags.filter((tag, at) => tag !== tags[at - 1]).join(' ');
};

/** What two class names have in common up to a `-` or `_`: `download` in `download-windows` and `download-unknown` */
const stemOf = (el: Element): string => /^([a-z][a-z0-9]{2,})[-_]/i.exec(el.attribs['class']?.trim() ?? '')?.[1]?.toLowerCase() ?? '';

/** How many times the text of the one in view a hidden alternative may have */
const ALTERNATIVE_LENGTH = 4;

/**
 * Whether the element is one of several alternatives, of which a script shows
 * the one that fits the visitor: a download box for each system. They stand
 * side by side with names of one stem and the same parts under a heading, at
 * least two are hidden, and one of about the same length is in view.
 */
function isAlternative($: CheerioAPI, el: Element, text: string): boolean {
  const stem = stemOf(el);
  const parts = outline($, el);
  if (!stem || !/^h[1-6] /.test(parts)) return false;
  const alike = ($(el).siblings(el.name).toArray() as Element[]).filter((other) => stemOf(other) === stem && outline($, other) === parts);
  const isAway = (other: Element): boolean => REMOVED.test(styleOf(other)) || NO_SIZE.test(styleOf(other)) || 'hidden' in other.attribs;
  const inView = alike.filter((other) => !isAway(other));
  return (
    alike.length > inView.length &&
    inView.some((other) => text.length <= $(other).text().replace(/\s+/g, ' ').trim().length * ALTERNATIVE_LENGTH)
  );
}

/** The text of a box that an inline style hides, without the parts that `font-size: 0` leaves in view because they set a size again */
function hiddenCopy($: CheerioAPI, el: Element): string {
  const left = `${NOT_COPY}, ${CHOICES}`;
  if ($(el).is(left)) return '';
  const sized = REMOVED.test(styleOf(el)) ? [] : $(el).find('[style]').toArray();
  if ($(el).find(left).length === 0 && !sized.some((part) => OWN_SIZE.test(styleOf(part)))) return $(el).text();
  const copy = $(el).clone();
  if (sized.length > 0) copy.find('[style]').filter((_, part) => OWN_SIZE.test(styleOf(part))).remove();
  return copy.find(left).remove().end().text();
}

/** Whether a box around the element hides it already, and so was judged with it */
function isInHiddenBox($: CheerioAPI, el: Element): boolean {
  return $(el).parents('[style]').toArray().some((box) => {
    if (REMOVED.test(styleOf(box))) return true;
    return NO_SIZE.test(styleOf(box)) && ![el, ...$(el).parentsUntil(box).toArray()].some((between) => OWN_SIZE.test(styleOf(between)));
  });
}

/**
 * Rule: Text hidden with an inline style
 *
 * Text a crawler reads and a visitor cannot see is the pattern Google's
 * hidden-text spam policy describes. Only inline styles are visible here.
 * Navigation, dialogs, tab panels, screen-reader classes and text the page
 * shows on demand are exempt.
 */
export const hiddenTextRule = defineRule({
  id: 'content-hidden-text',
  name: 'Hidden Text',
  description:
    'Checks for long text hidden with an inline style, excluding navigation, dialogs, and screen-reader text',
  category: 'content',
  weight: 6,
  run: (context: AuditContext) => {
    const { $ } = context;
    const samples: string[] = [];
    let blocks = 0;
    let withData = 0;
    const codeBoxes = inCodeBoxes($);

    $('[style]').each((_, el) => {
      const node = $(el);
      if (!REMOVED.test(styleOf(el)) && !NO_SIZE.test(styleOf(el))) return;
      if (codeBoxes.has(el)) return;
      if (node.closest('script, style, noscript, svg, template, pre, code, nav, [role="navigation"], [role="dialog"], [role="menu"]').length) {
        return;
      }
      if (isInHiddenBox($, el)) return;
      const classAndId = `${node.attr('class') || ''} ${node.attr('id') || ''}`;
      if (EXEMPT.test(classAndId) || node.closest(PANEL).length) return;

      if (shownWithoutScripts($).some((name) => node.hasClass(name))) return;
      if (isMenuPanel($, el)) return;

      const text = hiddenCopy($, el).replace(/\s+/g, ' ').trim();
      if (text.length < MIN_CHARS || isData(text)) return;
      if (isShownOnDemand($, el) || isShownByFramework($, el) || isFullTitle($, el, text) || isAlternative($, el, text)) return;
      blocks++;
      if (node.is('[itemscope]') || node.find('[itemscope]').length > 0) withData++;
      if (samples.length < SAMPLE_LIMIT) samples.push(text.slice(0, 120));
    });

    if (blocks === 0) {
      return pass('content-hidden-text', 'No long text hidden with an inline style', {
        samples: [],
      });
    }

    return warn(
      'content-hidden-text',
      `${counted(blocks, 'block')} of text ${agree(blocks, 'is', 'are')} hidden with an inline style`,
      {
        samples,
        blocks,
        recommendation:
          `Check that a visitor can open this text: a tab, a menu or a form message that a script file shows is fine. ${
            withData > 0
              ? `${withData === blocks ? 'It holds' : `${counted(withData, 'block')} of it ${agree(withData, 'holds', 'hold')}`} the page's structured data (itemscope), so do not delete it as it is: show the same facts on the page, or move them to JSON-LD.`
              : 'Remove text that nothing shows.'
          } Screen-reader text should use a dedicated class such as sr-only, which this rule ignores.`,
      }
    );
  },
});
