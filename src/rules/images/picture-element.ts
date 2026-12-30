import type { AuditContext } from '../../types.js';
import { listed } from './markup.js';
import { defineRule, pass, fail } from '../define-rule.js';
import { agree, counted, every } from '../count.js';

/**
 * Rule: Validate that picture elements have required img fallback
 */
export const pictureElementRule = defineRule({
  id: 'images-picture-element',
  name: 'Picture Element Validation',
  description: 'Validates that picture elements have required img fallback',
  category: 'images',
  weight: 10,
  run: (context: AuditContext) => {
    const { pictureElements } = context;

    if (pictureElements.length === 0) {
      return pass('images-picture-element', 'No picture elements found on page', {
        pictureCount: 0,
      });
    }

    const missingFallback = pictureElements.filter((p) => !p.hasImgFallback);
    const noSources = pictureElements.filter((p) => p.sourceCount === 0);

    const issues: string[] = [];
    if (missingFallback.length > 0) {
      issues.push(
        `${counted(missingFallback.length, 'picture element')} missing img fallback`
      );
    }
    if (missingFallback.length > 0) {
      return fail('images-picture-element', issues.join('; '), {
        totalPictures: pictureElements.length,
        missingFallback: missingFallback.length,
        noSources: noSources.length,
        images: listed(missingFallback.flatMap((picture) => (picture.firstSource ? [{ src: picture.firstSource }] : []))),
        suggestion: missingFallback.every((p) => p.sourceCount === 0)
          ? 'They hold no image and no <source>: a <picture> is for one image, so use a <div> or <figure> for other content'
          : 'Every <picture> element must contain an <img> element as fallback for browsers that do not support picture',
      });
    }

    // Check for modern format usage
    const withModernFormats = pictureElements.filter((p) =>
      p.sourceTypes.some((t) => t.includes('webp') || t.includes('avif'))
    );

    return pass(
      'images-picture-element',
      `${every(pictureElements.length, 'picture element')} ${agree(pictureElements.length, 'is', 'are')} valid (${withModernFormats.length} ${agree(withModernFormats.length, 'uses', 'use')} modern formats)`,
      {
        totalPictures: pictureElements.length,
        // Valid HTML: a <picture> may hold no <source> (WHATWG HTML), and frameworks write it that way
        noSources: noSources.length,
        withModernFormats: withModernFormats.length,
        avgSourcesPerPicture: (
          pictureElements.reduce((sum, p) => sum + p.sourceCount, 0) /
          pictureElements.length
        ).toFixed(1),
      }
    );
  },
});
