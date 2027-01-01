import type { AuditContext } from '../../types.js';
import { withStreamedParts } from '../../pages/streamed.js';
import { defineRule, notMeasured, pass, warn, fail } from '../define-rule.js';
import type { Cheerio, CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import { agree, counted } from '../count.js';

const OUTLINE_REMOVED = /outline\s*:\s*(?:none|0(?:px)?)\s*(?:!important\s*)?(?:;|$)/i;
const DRAWS_FOCUS = /(?:box-shadow|border(?:-[a-z]+)*|background(?:-color)?|outline|text-decoration(?:-line)?)\s*:\s*(?!none|transparent|0(?:px)?\s*(?:;|!|$))/i;

/** `onfocus="this.style.borderColor='#e4007d'"` */
const DRAWS_BY_SCRIPT = /style\.(?:border|boxShadow|outline|background)\w*\s*=\s*["'`](?!none|transparent|0)/i;

const OPACITY_SHOWN = /(?:^|[;{\s])opacity\s*:\s*(?:0?\.0*[1-9]|1)/i;
/** `.tab .ripple.is-focused::before`: what comes before the part that knows of the focus. Nothing focusable lies in a control, so the focus is the control's */
const FOCUS_INSIDE = /^(.*\S)\s+[^\s>+~]*focus[^\s>+~]*$/i;

/**
 * A class a script puts on the page once somebody uses the keyboard, before
 * the control it styles: `.keyboard-navigation .link:focus`, `.focus-ring-active :focus`.
 */
const KEYBOARD_MODE = /^\S*[.\w-]*(?:keyboard|focus-?(?:ring|visible)|user-is-tabbing)[\w-]*\S*\s+(.*)$/i;
/** `:not(.x)` says which controls are left out; the others are covered */
const LEFT_OUT = /:not\([^()]*\)/g;
/** The boxes a composite widget is held in: Tab passes through one to the part chosen in it (ARIA practices, "roving tabindex") */
const PASSES_FOCUS_ON = /^(?:tablist|toolbar|radiogroup|menubar)$/;

/**
 * Rule: Focus Visible
 *
 * Checks for CSS that may remove or hide focus indicators,
 * making keyboard navigation difficult.
 *
 * Problematic patterns:
 * - outline: none / outline: 0 without alternative focus styles
 * - :focus { outline: none } in stylesheets
 * - .button { outline: none } on a control that no other rule gives a focus style
 *
 * Only the page's own <style> elements are read; a script or an external
 * stylesheet may still add a focus style, so a class warns once per page and
 * the message says which CSS was read. What a page draws once a script notices
 * the keyboard counts as drawn.
 */
export const focusVisibleRule = defineRule({
  id: 'a11y-focus-visible',
  name: 'Focus Visible',
  description: 'Flags CSS that removes or hides the keyboard focus outline',
  category: 'a11y',
  weight: 8,
  run: (context: AuditContext) => {
    const $ = withStreamedParts(context.$);

    /** Each problem once, for however many copies of its rule */
    const issues: string[] = [];
    const report = (issue: string) => {
      if (!issues.includes(issue)) issues.push(issue);
    };
    /** Controls an issue names already: `.field` and `.field:focus` of one field are one problem */
    const told = new Set<Element>();
    /** Rules for something this page's HTML does not hold */
    const unused = new Set<string>();
    let hasOutlineNone = false;
    let hasFocusVisibleSupport = false;

    // Check inline styles for outline: none
    $('[style*="outline"]').each((_, el) => {
      const $el = $(el);
      const style = $el.attr('style') || '';

      if (/outline\s*:\s*(none|0)/i.test(style)) {
        const tag = el.tagName?.toLowerCase() || 'element';
        const id = $el.attr('id');
        const selector = id ? `${tag}#${id}` : tag;

        // Check if element is interactive
        if (isInteractive($el) && !passesFocusOn($el) && !DRAWS_BY_SCRIPT.test($el.attr('onfocus') ?? '')) {
          report(`${selector} has outline:none inline style`);
          hasOutlineNone = true;
        }
      }
    });

    // Every rule of every <style>, innermost blocks included
    const rules: Array<{ selectors: string[]; body: string }> = [];
    $('style').each((_, el) => {
      const css = ($(el).html() || '').replace(/\/\*[\s\S]*?\*\//g, '');
      for (const block of css.split('}')) {
        const parts = block.split('{');
        const body = parts.pop() ?? '';
        const selector = parts.pop() ?? '';
        rules.push({ selectors: selector.split(',').map((s) => s.trim()), body });
      }
    });
    // A focus style that draws something; opacity on a tooltip does not
    const drawn = new Set<string>();
    for (const { selectors, body } of rules) {
      for (const selector of selectors) {
        const at = selector.match(/^(.*?):focus(?:-visible)?$/);
        if (!at || !DRAWS_FOCUS.test(body)) continue;
        drawn.add(at[1]);
        const styledByKeyboard = KEYBOARD_MODE.exec(at[1]);
        if (styledByKeyboard && matching($, at[1]).length === 0) drawn.add(styledByKeyboard[1]!.replace(LEFT_OUT, ''));
        if (selector.endsWith(':focus-visible')) hasFocusVisibleSupport = true;
      }
    }
    // Drawn on a part inside the control: Material's tab lights its `.mdc-tab__ripple::before`
    const drawnInside = new Set<string>();
    for (const { selectors, body } of rules) {
      const onBox = OPACITY_SHOWN.test(body);
      if (!onBox && !DRAWS_FOCUS.test(body)) continue;
      for (const selector of selectors) {
        const at = FOCUS_INSIDE.exec(selector);
        // Opacity shows a box the control draws, or a tooltip, which is no focus style
        if (at && (DRAWS_FOCUS.test(body) || /::?(?:before|after)$/.test(selector))) drawnInside.add(at[1]!);
      }
    }
    /** What stands in a box that draws the ring for the one control in it */
    const ringed = new Set<Element>();
    // A ring on the box around a search field: `.search:focus-within { border-color: red }`
    for (const { selectors, body } of rules) {
      if (!DRAWS_FOCUS.test(body)) continue;
      for (const selector of selectors) {
        const box = /^(.*\S):focus-within$/.exec(selector)?.[1];
        if (box && (isFieldBox($, box) || isControlBox($, box))) {
          drawnInside.add(`${box} *`);
          for (const el of matching($, `${box} *`)) ringed.add(el);
        }
      }
    }
    const styled = (base: string) => drawn.has(base) || drawn.has('') || drawn.has('*');
    for (const { selectors, body } of rules) {
      if (!OUTLINE_REMOVED.test(body)) continue;
      for (const selector of selectors) {
        const focus = selector.match(/^(.*):focus$/);
        const reached = focus ? matching($, focus[1] || '*') : [];
        const isRinged = reached.length > 0 && reached.every((el) => ringed.has(el));
        if (focus && !styled(focus[1]) && !isRinged) {
          const reach = reachOf($, focus[1]);
          if (reach !== 'no control') {
            const said = `${selector} removes the focus outline and draws nothing in its place`;
            if (reach === 'nothing here') unused.add(said);
            else {
              report(said);
              for (const el of matching($, focus[1] || '*')) told.add(el);
            }
          }
        } else if (selector === '*' && !styled('*')) {
          report('Global selector removes all outlines');
        } else if (/^(?:a|button|input|select|textarea)$/i.test(selector) && !styled(selector)) {
          report(`${selector} removes the focus outline and has no focus style`);
        }
      }
    }
    // External stylesheets are not read, and what they draw on focus is not known
    const externalStyles = $('link[rel="stylesheet"]').length;
    const byClass = controlsWithoutFocus($, rules, drawn, drawnInside, told);
    if (byClass) report(byClass + (externalStyles > 0 ? ` (${counted(externalStyles, 'external stylesheet')} not read)` : ''));
    if (issues.length > 0) hasOutlineNone = true;

    // Check for tabindex without visible focus management
    const customTabindex = $('[tabindex]:not([tabindex="-1"])').length;

    if (issues.length === 0 && !hasOutlineNone && unused.size > 0) {
      return notMeasured(
        'a11y-focus-visible',
        `The page's CSS takes the focus outline from ${counted(unused.size, 'selector')} that ${agree(unused.size, 'matches', 'match')} nothing in its HTML; whether a script adds such a control needs a rendered check`,
        { unusedRules: [...unused].slice(0, 10), externalStylesheets: externalStyles },
        'could-not-verify'
      );
    }

    if (issues.length === 0 && !hasOutlineNone) {
      return pass('a11y-focus-visible', 'No focus indicator issues detected', {
        hasFocusVisibleSupport,
        customTabindexElements: customTabindex,
        externalStylesheets: externalStyles,
        note: externalStyles > 0 ? 'External stylesheets not analyzed' : undefined,
      });
    }

    if (issues.length > 3) {
      return fail(
        'a11y-focus-visible',
        `Found ${issues.length} focus indicator issues`,
        {
          issues: issues.slice(0, 10),
          totalIssues: issues.length,
          externalStylesheets: externalStyles,
        }
      );
    }

    return warn(
      'a11y-focus-visible',
      `Found ${counted(issues.length, 'potential focus indicator issue')}`,
      {
        issues,
        externalStylesheets: externalStyles,
        recommendation: 'Ensure all interactive elements have visible focus indicators',
      }
    );
  },
});

/** What Tab stops at; `tabindex="-1"` takes the focus from a script only, as the target of a skip link does */
const TAB_STOPS = 'a[href], area[href], button, input:not([type="hidden"]), select, textarea, summary, iframe, audio[controls], video[controls], [contenteditable]:not([contenteditable="false"]), [tabindex]';

/**
 * What a `:focus` rule names on this page: something Tab stops at, only what
 * it does not (a card's `<header>`), or nothing, where a stylesheet is shared
 * by pages that lack the part or a script adds it later.
 */
function reachOf($: CheerioAPI, selector: string): 'a control' | 'no control' | 'nothing here' {
  if (selector === '') return 'a control';
  try {
    const found = $(selector);
    if (found.length === 0) return 'nothing here';
    return found.filter(TAB_STOPS).filter((_, el) => !(Number($(el).attr('tabindex')) < 0)).length > 0 ? 'a control' : 'no control';
  } catch {
    // A selector the parser does not know: taken at its word
    return 'a control';
  }
}

/** The elements a selector names; none for one the parser does not know */
function matching($: CheerioAPI, selector: string): Element[] {
  try {
    return $(selector).toArray() as Element[];
  } catch {
    return [];
  }
}

/** Controls a box may hold and still show by its own ring which part has the focus: a field, its button, one that clears it */
const FEW_CONTROLS = 3;

/** Whether every box a selector names is drawn around one field. A whole form or a menu lit up does not say where the focus is */
function isFieldBox($: CheerioAPI, selector: string): boolean {
  const boxes = matching($, selector);
  return boxes.length > 0 && boxes.every((box) => {
    const controls = $(box).find(CONTROLS);
    return controls.length <= FEW_CONTROLS && controls.filter('input:not([type="submit"]):not([type="button"]), select, textarea').length === 1;
  });
}

/** Whether every box a selector names holds one control, as a card that is one link does: its ring says where the focus is */
function isControlBox($: CheerioAPI, selector: string): boolean {
  const boxes = matching($, selector);
  return boxes.length > 0 && boxes.every((box) => $(box).find(CONTROLS).length === 1);
}

/** A selector that ends in a plain class: `.btn`, `a.btn`, `.card .btn` */
const CLASS_SELECTOR = /^[^:[\]]*\.[\w-]+$/;
/** A field nobody sees takes the focus for the box drawn around it, so a ring on the field itself would show nothing */
const SEE_THROUGH = /(?:^|;)\s*opacity\s*:\s*0?\.?0+\s*(?:!important\s*)?(?:;|$)/i;
const CONTROLS = 'a[href], button, input:not([type="hidden"]), select, textarea';

/**
 * The controls on this page whose class takes the focus outline away while no
 * rule in the page draws a focus style on them, as one issue; null when none.
 */
function controlsWithoutFocus(
  $: CheerioAPI,
  rules: Array<{ selectors: string[]; body: string }>,
  drawn: Set<string>,
  drawnInside: Set<string>,
  told: Set<Element>
): string | null {
  // `:focus-visible { outline: ... }` alone covers every control
  if (drawn.has('') || drawn.has('*')) return null;
  const removing = [
    ...new Set(rules.filter(({ body }) => OUTLINE_REMOVED.test(body) && !SEE_THROUGH.test(body)).flatMap(({ selectors }) => selectors)),
  ].filter((selector) => CLASS_SELECTOR.test(selector));
  if (removing.length === 0) return null;

  const matches = (el: Element, selector: string): boolean => {
    try {
      return $(el).is(selector);
    } catch {
      // A selector the parser does not know styles nothing we can name
      return false;
    }
  };
  const focusStyles = [...drawn, ...drawnInside];
  const found = new Set<string>();
  let count = 0;
  for (const el of $(CONTROLS).toArray() as Element[]) {
    if (told.has(el) || el.attribs['tabindex'] === '-1' || 'disabled' in el.attribs) continue;
    const by = removing.find((selector) => matches(el, selector));
    if (!by || focusStyles.some((selector) => matches(el, selector))) continue;
    if ($(el).closest('[aria-hidden="true"], [hidden]').length > 0) continue;
    count++;
    found.add(by);
  }
  if (count === 0) return null;
  const names = [...found];
  return `${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''} ${agree(names.length, 'takes', 'take')} the focus outline from ${counted(count, 'control')}, and the CSS in the page's HTML gives ${agree(count, 'it', 'them')} no focus style`;
}

/** Whether Tab moves on from the element to a part of it: a list of tabs that is focusable itself */
function passesFocusOn($el: Cheerio<Element>): boolean {
  return PASSES_FOCUS_ON.test(($el.attr('role') ?? '').trim().toLowerCase()) && $el.find('button, a[href], [role]').length > 0;
}

function isInteractive($el: Cheerio<Element>): boolean {
  const tag = $el.prop('tagName')?.toLowerCase();
  const role = $el.attr('role');

  const interactiveTags = ['a', 'button', 'input', 'select', 'textarea'];
  const interactiveRoles = ['button', 'link', 'checkbox', 'radio', 'tab', 'menuitem'];

  if (interactiveTags.includes(tag || '')) {
    return true;
  }

  if (role && interactiveRoles.includes(role)) {
    return true;
  }

  // Has tabindex
  const tabindex = $el.attr('tabindex');
  if (tabindex && tabindex !== '-1') {
    return true;
  }

  return false;
}
