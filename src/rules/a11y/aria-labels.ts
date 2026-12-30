import { namedByChild } from './button-name.js';
import { isOffPage, isWrittenByScript, hiddenByClass, quoted, readText, visibleText } from './visible-text.js';
import type { AuditContext } from '../../types.js';
import { withStreamedParts } from '../../pages/streamed.js';
import { defineRule, notMeasured, pass, warn, fail } from '../define-rule.js';
import type { Cheerio, CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import { agree, counted } from '../count.js';
import { registrableDomain } from '../../crawler/scope.js';

interface MissingAriaLabel {
  /** Element tag name */
  tag: string;
  /** Element type attribute if present */
  type?: string;
  /** Element id if present */
  id?: string;
  /** Element class if present */
  class?: string;
  /** Why it needs a label */
  reason: string;
}

/**
 * Interactive elements that require accessible names. Buttons and form fields
 * are left to a11y-button-name and a11y-form-labels, which score them.
 */
const INTERACTIVE_SELECTORS = [
  'a[href]:not([aria-label]):not([aria-labelledby])',
  '[role="link"]:not(a):not([aria-label]):not([aria-labelledby])',
  '[role="checkbox"]:not(input):not([aria-label]):not([aria-labelledby])',
  '[role="radio"]:not(input):not([aria-label]):not([aria-labelledby])',
  '[role="tab"]:not(button):not(a):not([aria-label]):not([aria-labelledby])',
  '[role="menuitem"]:not(button):not(a):not([aria-label]):not([aria-labelledby])',
  '[role="option"]:not(option):not([aria-label]):not([aria-labelledby])',
];

/**
 * Fields built from other elements, such as a code editor's
 * `<div role="textbox" contenteditable>`. What stands in one is its value, so
 * its text names nothing. A native field is a11y-form-labels' to judge.
 */
const FIELD_ROLES = ['textbox', 'searchbox', 'spinbutton', 'slider'];
const NATIVE = 'input, select, textarea, button';

const isField = ($el: Cheerio<Element>): boolean => FIELD_ROLES.includes(($el.attr('role') ?? '').trim().toLowerCase());

const siteOf = (address: string | undefined): string => {
  try {
    return registrableDomain(new URL(address ?? '', 'https://relative.invalid/').hostname) ?? '';
  } catch {
    return '';
  }
};

/**
 * An empty link a script on the page replaces with an embed:
 * `<a href="https://…/post/1" data-iframely-url="https://iframely.net/api/…"></a>`
 * beside `iframely.net/embed.js`. Told by a `data-` address on another site
 * whose script the page loads.
 */
function isEmbedPlaceholder($: CheerioAPI, el: Element, pageUrl: string): boolean {
  if (el.name !== 'a' || $(el).children().length > 0 || $(el).text().trim() !== '') return false;
  const services = Object.entries(el.attribs)
    .filter(([name, value]) => name.startsWith('data-') && /^(?:https?:)?\/\//i.test(value))
    .map(([, value]) => siteOf(value))
    .filter((site) => site !== '' && site !== siteOf(pageUrl));
  return services.length > 0 && $('script[src]').toArray().some((script) => services.includes(siteOf($(script).attr('src'))));
}

/**
 * Check if element has accessible name via text content, title, or associated label
 */
function hasAccessibleName($: CheerioAPI, el: Element): boolean {
  const $el = $(el);

  // Check for text a screen reader reads
  if (!isField($el) && readText($, el)) {
    return true;
  }

  // Check for title attribute
  if (visibleText($el.attr('title'))) {
    return true;
  }

  // Check for value attribute on buttons
  if ($el.is('input[type="submit"], input[type="button"], input[type="reset"]')) {
    if ($el.attr('value')?.trim()) {
      return true;
    }
  }

  // Check for associated label (for form inputs)
  const id = $el.attr('id');
  if (id) {
    const label = $(`label[for="${quoted(id)}"]`);
    if (label.length > 0 && visibleText(label.text())) {
      return true;
    }
  }

  // Check for wrapping label
  const parentLabel = $el.closest('label');
  if (parentLabel.length > 0 && visibleText(parentLabel.text())) {
    return true;
  }

  // Check for aria-label or aria-labelledby (already filtered in selector, but double-check)
  if ($el.attr('aria-label')?.trim() || $el.attr('aria-labelledby')?.trim()) {
    return true;
  }

  // Check for a named icon inside: an img alt or an aria-label
  if (namedByChild($, el)) {
    return true;
  }

  // Check for SVG with title
  const svgTitle = $el.find('svg title').first().text().trim();
  if (svgTitle) {
    return true;
  }

  return false;
}

/**
 * The links and widgets without a name. `byScript` counts those whose text a
 * framework's script writes (`v-html`, `x-text`): the source does not say it,
 * and once the script has run (`hasRun`) an empty one is empty.
 */
function unnamedElements($: CheerioAPI, pageUrl: string, hasRun = false): { missingLabels: MissingAriaLabel[]; checked: number; byScript: number } {
  const missingLabels: MissingAriaLabel[] = [];
  let checked = 0;
  let byScript = 0;

  const fields = FIELD_ROLES.map((role) => `[role="${role}"]:not(${NATIVE}):not([aria-label]):not([aria-labelledby])`);
  for (const selector of [...INTERACTIVE_SELECTORS, ...fields]) {
    $(selector).each((_, node) => {
      // A CSS selector only ever matches elements, but cheerio types the
      // callback as AnyNode. Narrow rather than cast so a text or comment
      // node could not reach the tagName access below.
      if (!('tagName' in node)) return;
      const el: Element = node;
      // Assistive technology skips it; a11y-aria-hidden-focusable judges those a keyboard still reaches
      if ($(el).closest('[aria-hidden="true"]').length > 0 || isOffPage($, el)) return;
      if (hiddenByClass($, el) || isEmbedPlaceholder($, el, pageUrl)) return;
      checked++;

      if (!hasAccessibleName($, el)) {
        if (!hasRun && isWrittenByScript($, el)) {
          byScript++;
          return;
        }
        const $el = $(el);
        const tag = el.tagName?.toLowerCase() || 'unknown';

        missingLabels.push({
          tag,
          type: $el.attr('type'),
          id: $el.attr('id'),
          class: $el.attr('class')?.split(' ')[0], // First class only
          reason: getReasonForElement(tag, $el.attr('role')),
        });
      }
    });
  }
  return { missingLabels, checked, byScript };
}

/**
 * Rule: ARIA Labels
 *
 * Checks that buttons, links and other controls expose a name to assistive technology via:
 * - Text content
 * - aria-label or aria-labelledby
 * - Associated label element
 * - title attribute
 * - img alt text (for icon buttons)
 */
export const ariaLabelsRule = defineRule({
  id: 'a11y-aria-labels',
  name: 'ARIA Labels',
  description: 'Checks that links and custom widgets expose a name to assistive technology',
  category: 'a11y',
  weight: 10,
  run: (context: AuditContext) => {
    let { missingLabels, checked, byScript } = unnamedElements(withStreamedParts(context.$), context.url);
    // What a script wrote is read where it has run
    if (byScript > 0 && context.rendered$) ({ missingLabels, checked } = unnamedElements(context.rendered$, context.url, true));
    else if (missingLabels.length === 0 && byScript > 0) {
      return notMeasured(
        'a11y-aria-labels',
        `${counted(byScript, 'link or control', 'links or controls')} ${agree(byScript, 'has', 'have')} a text a script writes; what ${agree(byScript, 'it says', 'they say')} needs a rendered check`,
        { checkedElements: checked, writtenByScript: byScript },
        'needs-render'
      );
    }

    if (missingLabels.length === 0) {
      return pass('a11y-aria-labels', 'All interactive elements have accessible names', {
        checkedElements: checked,
      });
    }

    const severity = missingLabels.length > 5 ? 'fail' : 'warn';
    const message = `Found ${counted(missingLabels.length, 'interactive element')} without accessible names`;

    if (severity === 'fail') {
      return fail('a11y-aria-labels', message, {
        missingLabels: missingLabels.slice(0, 10),
        totalMissing: missingLabels.length,
        checkedElements: checked,
      });
    }

    return warn('a11y-aria-labels', message, {
      missingLabels: missingLabels.slice(0, 10),
      totalMissing: missingLabels.length,
      checkedElements: checked,
    });
  },
});

function getReasonForElement(tag: string, role?: string): string {
  if (role) {
    return `Elements with role="${role}" need accessible names for screen readers`;
  }

  switch (tag) {
    case 'button':
      return 'Buttons need accessible names for screen readers';
    case 'a':
      return 'Links need accessible names to describe their destination';
    case 'input':
      return 'Form inputs need labels for screen readers';
    case 'select':
      return 'Select elements need labels to describe their purpose';
    case 'textarea':
      return 'Textareas need labels to describe their purpose';
    default:
      return 'Interactive elements need accessible names';
  }
}
