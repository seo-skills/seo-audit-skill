import type { AuditContext } from '../../types.js';
import { defineRule, notMeasured, pass, warn, fail } from '../define-rule.js';
import type { Cheerio, CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import { hiddenByClass, isWrittenByScript, namedHidden, neverDrawn, quoted } from './visible-text.js';
import { agree, counted } from '../count.js';
import { withStreamedParts } from '../../pages/streamed.js';
import { undrawnTemplates } from '../content/utils/text-extractor.js';

interface UnlabeledInput {
  /** Input type */
  type: string;
  /** Input name attribute */
  name?: string;
  /** Input id attribute */
  id?: string;
  /** Placeholder text if present */
  placeholder?: string;
}

/**
 * A field nobody is shown, such as a trap for spam bots or the checkbox a menu
 * is opened with, or one a script has not drawn yet needs no name. One in a
 * closed `<dialog>`, or in a box whose class is `hidden`, does: it is met when
 * a script opens that. A field that is only see-through or clipped is read out.
 */
const isHiddenField = ($: CheerioAPI, $el: Cheerio<Element>): boolean =>
  $el.toArray().some((el) => neverDrawn($, el) || namedHidden($, el) !== null || hiddenByClass($, el) === 'stated') ||
  $el.parents('fieldset').toArray().some((set) => namedHidden($, set) === 'forced') ||
  $el.closest('[hidden], [inert], [aria-hidden="true"], [style*="display:none" i], [style*="display: none" i]').length > 0 ||
  undrawnTemplates($).some((box) => $(box).find($el).length > 0);

/** Whether an attribute of the field gives a script its label: `:aria-label="t.search"`, `data-i18n="[aria-label]search"` */
const isNamedByScript = ($el: Cheerio<Element>): boolean =>
  Object.entries($el.get(0)?.attribs ?? {}).some(
    ([name, value]) => (/[-:.]aria-label$/.test(name) && value.trim() !== '') || (name === 'data-i18n' && /\[aria-label\]\s*[^\s;[]/.test(value))
  );

/** The same field in the rendered page, by its id or else its name */
function renderedField(rendered$: CheerioAPI | undefined, $el: Cheerio<Element>): Cheerio<Element> | null {
  const [key, value] = $el.attr('id') ? ['id', $el.attr('id')!] : ['name', $el.attr('name')];
  if (!rendered$ || !value) return null;
  const found = rendered$(`[${key}="${quoted(value)}"]`) as Cheerio<Element>;
  return found.length === 1 ? found : null;
}

/**
 * Rule: Form Labels
 *
 * Checks that each form control gets its name from one of:
 * - <label for="id"> element
 * - Wrapping <label> element
 * - aria-label attribute
 * - aria-labelledby attribute
 *
 * Placeholder text alone is NOT sufficient as a label.
 */
export const formLabelsRule = defineRule({
  id: 'a11y-form-labels',
  name: 'Form Labels',
  description: 'Checks that each form control is named by a label, not by placeholder text alone',
  category: 'a11y',
  weight: 10,
  run: (context: AuditContext) => {
    const $ = withStreamedParts(context.$);

    const unlabeledInputs: UnlabeledInput[] = [];
    const labeledCount = { total: 0 };
    /** Fields whose label a script writes: what it will say is not in the HTML */
    let labelledByScript = 0;
    const isUnlabelled = ($el: Cheerio<Element>): boolean => {
      if (hasLabel($, $el) || isHiddenField($, $el)) return false;
      const ownName = isNamedByScript($el);
      // The rendered page holds what the script wrote
      const drawn = ownName ? renderedField(context.rendered$, $el) : null;
      if (drawn) return !hasLabel(context.rendered$!, drawn);
      if (!ownName && !labelsOf($, $el).toArray().some((label) => isWrittenByScript($, label))) return true;
      labelledByScript++;
      return false;
    };

    // Input types that require labels
    const inputSelector =
      'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]):not([type="image"])';

    $(inputSelector).each((_, el) => {
      const $el = $(el);
      labeledCount.total++;

      if (isUnlabelled($el)) {
        unlabeledInputs.push({
          type: $el.attr('type') || 'text',
          name: $el.attr('name'),
          id: $el.attr('id'),
          placeholder: $el.attr('placeholder'),
        });
      }
    });

    // Check select elements
    $('select').each((_, el) => {
      const $el = $(el);
      labeledCount.total++;

      if (isUnlabelled($el)) {
        unlabeledInputs.push({
          type: 'select',
          name: $el.attr('name'),
          id: $el.attr('id'),
        });
      }
    });

    // Check textarea elements
    $('textarea').each((_, el) => {
      const $el = $(el);
      labeledCount.total++;

      if (isUnlabelled($el)) {
        unlabeledInputs.push({
          type: 'textarea',
          name: $el.attr('name'),
          id: $el.attr('id'),
          placeholder: $el.attr('placeholder'),
        });
      }
    });

    if (labeledCount.total === 0) {
      return pass('a11y-form-labels', 'No form inputs found on page', {
        totalInputs: 0,
      });
    }

    if (unlabeledInputs.length === 0 && labelledByScript > 0) {
      return notMeasured(
        'a11y-form-labels',
        `${counted(labelledByScript, 'form input')} ${agree(labelledByScript, 'has', 'have')} a label only a script writes; what ${agree(labelledByScript, 'it says', 'they say')} needs a rendered check`,
        { labelledByScript, totalInputs: labeledCount.total },
        'needs-render'
      );
    }

    if (unlabeledInputs.length === 0) {
      return pass('a11y-form-labels', 'All form inputs have associated labels', {
        totalInputs: labeledCount.total,
      });
    }

    const percentUnlabeled = Math.round((unlabeledInputs.length / labeledCount.total) * 100);
    const message = `${unlabeledInputs.length} of ${labeledCount.total} form inputs lack proper labels`;

    // Fail if more than 30% unlabeled or more than 3 unlabeled
    if (percentUnlabeled > 30 || unlabeledInputs.length > 3) {
      return fail('a11y-form-labels', message, {
        unlabeledInputs: unlabeledInputs.slice(0, 10),
        totalUnlabeled: unlabeledInputs.length,
        totalInputs: labeledCount.total,
        note: 'Placeholder text is not a substitute for labels',
      });
    }

    return warn('a11y-form-labels', message, {
      unlabeledInputs,
      totalInputs: labeledCount.total,
      note: 'Placeholder text is not a substitute for labels',
    });
  },
});

/** The `<label>` elements of a field: those that point at it, and the one around it */
function labelsOf($: CheerioAPI, $el: Cheerio<Element>): Cheerio<Element> {
  const id = $el.attr('id');
  return (id ? $(`label[for="${quoted(id)}"]`) : $([])).add($el.closest('label')) as Cheerio<Element>;
}

function hasLabel($: CheerioAPI, $el: Cheerio<Element>): boolean {
  // Check for aria-label
  if ($el.attr('aria-label')?.trim()) {
    return true;
  }

  // Check for aria-labelledby
  const labelledBy = $el.attr('aria-labelledby');
  if (labelledBy) {
    const labelElement = $(`[id="${quoted(labelledBy.split(' ')[0]!)}"]`);
    if (labelElement.length > 0) {
      return true;
    }
  }

  // Check for associated label via id
  const id = $el.attr('id');
  if (id) {
    const label = $(`label[for="${quoted(id)}"]`);
    if (label.length > 0 && label.text().trim()) {
      return true;
    }
  }

  // Check for wrapping label
  const parentLabel = $el.closest('label');
  if (parentLabel.length > 0) {
    // Wrapping label should have text of its own. Drop the controls (an
    // option's or textarea's text is not a label) but keep text nested in
    // elements, as in <label><span>Email</span><input></label>.
    const labelText = parentLabel.clone().find('input, select, textarea, button').remove().end().text().trim();
    if (labelText) {
      return true;
    }
  }

  // Check for title attribute (acceptable but not preferred)
  if ($el.attr('title')?.trim()) {
    return true;
  }

  return false;
}
