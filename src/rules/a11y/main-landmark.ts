import type { AuditContext } from '../../types.js';
import { inTemplate } from '../../crawler/image-source.js';
import { withStreamedParts } from '../../pages/streamed.js';
import { isPagePart, PAGE_PART } from '../../pages/page-part.js';
import { defineRule, pass, warn, fail, notMeasured } from '../define-rule.js';

/**
 * Rule: Check for exactly one main landmark
 *
 * The main landmark is how a screen reader user skips past navigation to the
 * page's actual content. Broader than `a11y-landmark-regions`, which passes if
 * any landmark at all is present.
 */
export const mainLandmarkRule = defineRule({
  id: 'a11y-main-landmark',
  name: 'Main Landmark',
  description: 'Checks for a single <main> (or role="main") landmark, no more and no fewer',
  category: 'a11y',
  weight: 5,
  run: (context: AuditContext) => {
    const { url } = context;
    const $ = withStreamedParts(context.$);

    // A <main> in a <template> is on no page until a script puts it there, and
    // a streamed one takes the place of the one shown while it loads
    const count = $('main, [role="main"]').filter((_, el) => !inTemplate(el)).length;
    const details = { url, count };

    if (count === 0 && isPagePart(context)) {
      return notMeasured('a11y-main-landmark', PAGE_PART, details, 'not-applicable');
    }

    if (count === 0) {
      return fail(
        'a11y-main-landmark',
        'No main landmark found. Add <main> so users can skip directly to the content.',
        details
      );
    }

    if (count > 1) {
      return warn(
        'a11y-main-landmark',
        `${count} main landmarks found. Exactly one should identify the primary content.`,
        details
      );
    }

    return pass('a11y-main-landmark', 'Page has one main landmark', details);
  },
});
