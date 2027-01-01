import type { AuditContext, RuleOptionValues } from '../../types.js';
import { whyNotInSearch } from '../../pages/shown-instead.js';
import { defineRule, pass, warn, notMeasured, readRuleOptions } from '../define-rule.js';

const ID = 'core-description-length';

/**
 * No floor by default. Google, "Control your snippets in search results"
 * (https://developers.google.com/search/docs/appearance/snippet): "There's no
 * limit on how long a meta description can be, but the snippet is truncated
 * in Google Search results as needed, typically to fit the device width."
 * The same page's good examples are 80 and 108 characters long, and its only
 * "too short" example is two words. Lighthouse's `meta-description` audit
 * checks presence only. A team that keeps a house minimum sets `min_length`.
 */
const MIN_LENGTH = 0;

/**
 * Past this a description is likely cut in search results. A hint, not a
 * search requirement (no public source gives a character count; Google cuts
 * by width, which content-description-pixel-width estimates), so the rule is
 * advisory.
 */
const MAX_LENGTH = 160;

/**
 * Rule: meta description length (advisory)
 *
 * A missing or empty description is core-description-present's finding, so
 * this rule has nothing to measure there. `min_length` and `max_length` set
 * in `rule_options` still decide the verdict.
 */
export const descriptionLengthRule = defineRule({
  id: ID,
  name: 'Meta Description Length',
  description: `Warns on a meta description over ${MAX_LENGTH} characters, or under a configured min_length; truncation is estimated by content-description-pixel-width`,
  category: 'core',
  weight: 1,
  advisory: true,
  informational: true,
  options: {
    min_length: { type: 'number', default: MIN_LENGTH, min: 0, max: 1000, description: 'Shortest description that passes, in characters (0: no minimum)' },
    max_length: { type: 'number', default: MAX_LENGTH, min: 1, max: 1000, description: 'Longest description that passes, in characters' },
  },
  run: async (context: AuditContext, options?: RuleOptionValues) => {
    const { $ } = context;
    const opts = readRuleOptions(descriptionLengthRule, options);
    const minLength = opts.min_length as number;
    const maxLength = opts.max_length as number;
    const descriptionElement = $('meta[name="description" i]');
    const content = descriptionElement.length > 0 ? descriptionElement.first().attr('content')?.trim() : undefined;

    if (!content) {
      return notMeasured(
        ID,
        'No meta description to measure; core-description-present reports a missing or empty one',
        { found: descriptionElement.length > 0 },
        'not-applicable'
      );
    }

    const hidden = whyNotInSearch(context);
    if (hidden) {
      return notMeasured(ID, `Not judged: ${hidden}, so no search result shows its description`, { length: content.length }, 'not-applicable');
    }

    const length = content.length;
    const details = { length, minLength, maxLength, description: content };

    if (length < minLength) {
      return warn(
        ID,
        `Meta description is ${length} characters, under the configured minimum of ${minLength}`,
        details
      );
    }

    if (length > maxLength) {
      return warn(
        ID,
        `Meta description is ${length} characters, over ${maxLength}: search results may cut it (content-description-pixel-width estimates where)`,
        details
      );
    }

    return pass(ID, `Meta description is ${length} characters`, details);
  },
});
