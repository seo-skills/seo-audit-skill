import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import type { AuditContext } from '../../types.js';
import { imageMarkup, listed } from './markup.js';
import { defineRule, pass, fail } from '../define-rule.js';
import { counted, every } from '../count.js';

/** Declared to be decoration; a name the author gave it all the same (`aria-label`) takes that back */
const isDecoration = ($: CheerioAPI, el: Element): boolean =>
  $(el).closest('[aria-hidden="true"]').length > 0 || (/^(?:presentation|none)$/i.test(el.attribs['role']?.trim() ?? '') && !el.attribs['aria-label']?.trim());

/**
 * Rule: Check all images have alt attribute
 * Images must have alt attributes for accessibility and SEO. One its markup
 * takes from screen readers, with `role="presentation"` or
 * `aria-hidden="true"` on it or around it, says what `alt=""` says.
 */
export const altPresentRule = defineRule({
  id: 'images-alt-present',
  name: 'Image Alt Attribute Present',
  description: 'Checks that all images have alt attributes for accessibility and SEO',
  category: 'images',
  weight: 20,
  run: (context: AuditContext) => {
    const { images } = context;

    if (images.length === 0) {
      return pass(
        'images-alt-present',
        'No images found on page',
        { imageCount: 0 }
      );
    }

    const markup = imageMarkup(context);
    const withoutAlt = images.filter((img) => !img.hasAlt);
    // An address used twice needs every tag of it without an alt to be decoration
    const missingAlt = withoutAlt.filter(({ src }) => {
      const tags = markup.get(src)?.tags.filter((el) => el.attribs['alt'] === undefined) ?? [];
      return tags.length === 0 || !tags.every((el) => isDecoration(context.$, el));
    });
    const decorative = withoutAlt.length - missingAlt.length;

    if (missingAlt.length > 0) {
      const percentage = ((missingAlt.length / images.length) * 100).toFixed(1);

      return fail(
        'images-alt-present',
        `Found ${counted(missingAlt.length, 'image')} missing alt attribute (${percentage}% of images)`,
        {
          missingCount: missingAlt.length,
          totalImages: images.length,
          ...(decorative > 0 && { decorativeWithoutAlt: decorative }),
          missingAltImages: listed(missingAlt.map((img) => ({ src: img.src }))),
          suggestion: 'Add alt text that says what the image shows; one that only decorates gets alt=""',
        }
      );
    }

    return pass(
      'images-alt-present',
      `${every(images.length, 'image')} ${images.length === 1 ? 'has an alt attribute' : 'have alt attributes'}${decorative > 0 ? `, or ${images.length === 1 ? 'is' : 'are'} marked as decoration` : ''}`,
      { totalImages: images.length, ...(decorative > 0 && { decorativeWithoutAlt: decorative }) }
    );
  },
});
