import type { AuditContext } from '../../types.js';
import { listed } from './markup.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { agree, counted, every } from '../count.js';

/**
 * Rule: Check for proper use of figure and figcaption elements
 */
export const figureCaptionsRule = defineRule({
  id: 'images-figure-captions',
  name: 'Figure Captions',
  description: 'Checks that <figure> blocks pair their media with a <figcaption>',
  category: 'images',
  weight: 5,
  run: (context: AuditContext) => {
    const { figures } = context;

    if (figures.length === 0) {
      return pass('images-figure-captions', 'No figure elements found on page', {
        figureCount: 0,
      });
    }

    const withoutCaptions = figures.filter((f) => !f.hasFigcaption && f.imageCount > 0);
    // A figure may hold a quote, code, a table or a video instead (WHATWG HTML)
    const withoutImages = figures.filter((f) => f.imageCount === 0);

    const issues: string[] = [];
    if (withoutCaptions.length > 0) {
      issues.push(`${counted(withoutCaptions.length, 'figure')} missing figcaption`);
    }
    if (issues.length > 0) {
      return warn('images-figure-captions', issues.join('; '), {
        totalFigures: figures.length,
        withoutCaptions: withoutCaptions.length,
        withoutImages: withoutImages.length,
        // An image drawn inline (`data:`) has no address to name
        images: listed(withoutCaptions.flatMap((figure) => figure.images ?? []).map((src) => ({ src }))),
        suggestion:
          'Add figcaption elements to describe figure content for accessibility',
      });
    }

    return pass(
      'images-figure-captions',
      `${every(figures.length, 'figure element')} ${agree(figures.length, 'has', 'have')} a proper figcaption`,
      { totalFigures: figures.length }
    );
  },
});
