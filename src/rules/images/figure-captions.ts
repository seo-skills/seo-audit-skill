import type { AuditContext } from '../../types.js';
import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import { imageAttribute, imageSource, inTemplate } from '../../crawler/image-source.js';
import { listed } from './markup.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { agree, counted, every } from '../count.js';

/** Whether the author took an image out of what a screen reader says, itself or with what is around it; an empty alt alone may be an oversight */
function isDecoration($: CheerioAPI, img: Element): boolean {
  const role = (img.attribs['role'] ?? '').trim().toLowerCase();
  return $(img).closest('[aria-hidden="true"]').length > 0 || role === 'presentation' || role === 'none';
}

/** "icon-loading.png", "spinner.gif" with an empty alt: what turns until the photo beside it is there */
const isLoadingIcon = ({ attribs }: Element): boolean => attribs['alt']?.trim() === '' && /(?:^|[/_-])(?:loading|loader|spinner)\.(?:gif|png|svg|webp)(?:$|\?)/i.test(attribs['src'] ?? '');

/**
 * Whether a figure needs no caption: its images say what they show, it has a
 * name of its own, or its author says it is no figure (`role="presentation"`,
 * an avatar beside a name). An image hidden from assistive technology is
 * decoration laid over the figure, and says nothing about the others; so is
 * a loading icon with an empty alt. A figure in a link or button with words of
 * its own is the picture of those words.
 */
function isDescribed($: CheerioAPI, figure: Element): boolean {
  const role = (figure.attribs['role'] ?? '').trim().toLowerCase();
  if (role === 'presentation' || role === 'none' || $(figure).closest('[aria-hidden="true"]').length > 0) return true;
  if (figure.attribs['aria-label']?.trim() || figure.attribs['aria-labelledby']?.trim()) return true;
  const control = $(figure).closest('a, button');
  if (control.length > 0 && control.text().trim() !== $(figure).text().trim()) return true;
  return $(figure)
    .find('img')
    .toArray()
    .filter((img) => !isDecoration($, img) && !isLoadingIcon(img))
    .every((img) => {
      const source = imageSource($, img);
      return Boolean((source ? imageAttribute(img, source, 'alt') : img.attribs['alt'])?.trim());
    });
}

/** Whether an element, or one around it, is taken off the page by its own style */
const isHidden = ($: CheerioAPI, el: Element): boolean =>
  $(el).closest('[style*="display" i]').toArray().some((at) => /(?:^|;)\s*display\s*:\s*none/i.test((at as Element).attribs['style'] ?? ''));

/**
 * Rule: Check for proper use of figure and figcaption elements
 *
 * A caption is optional (WHATWG HTML, "The figure element"). What a reader
 * misses is a figure nothing describes: no caption, and an image without alt
 * text.
 */
export const figureCaptionsRule = defineRule({
  id: 'images-figure-captions',
  name: 'Figure Captions',
  description: 'Checks that <figure> blocks pair their media with a <figcaption>',
  category: 'images',
  weight: 5,
  run: (context: AuditContext) => {
    const { figures, $ } = context;

    if (figures.length === 0) {
      return pass('images-figure-captions', 'No figure elements found on page', {
        figureCount: 0,
      });
    }

    // The same elements in the same order as `figures`
    const elements = $('figure').toArray().filter((el) => !inTemplate(el));
    const uncaptioned = figures.map((f, at) => ({ ...f, at })).filter((f) => !f.hasFigcaption && f.imageCount > 0);
    const bare = uncaptioned.filter(({ at }) => !elements[at] || !isDescribed($, elements[at]));
    const described = uncaptioned.length - bare.length;
    // A hidden second copy of a figure, kept for an editor, is the same figure
    const shown = new Set(bare.filter(({ at }) => !elements[at] || !isHidden($, elements[at])).flatMap(({ images }) => images ?? []));
    const withoutCaptions = bare.filter(({ at, images }) => !elements[at] || !images?.length || !isHidden($, elements[at]) || !images.every((src) => shown.has(src)));
    // A figure may hold a quote, code, a table or a video instead (WHATWG HTML)
    const withoutImages = figures.filter((f) => f.imageCount === 0);

    const issues: string[] = [];
    if (withoutCaptions.length > 0) {
      issues.push(`${counted(withoutCaptions.length, 'figure')} missing figcaption and alt text`);
    }
    if (issues.length > 0) {
      return warn('images-figure-captions', issues.join('; '), {
        totalFigures: figures.length,
        withoutCaptions: withoutCaptions.length,
        withoutImages: withoutImages.length,
        ...(described > 0 && { withoutCaptionsButDescribed: described }),
        // An image drawn inline (`data:`) has no address to name
        images: listed(withoutCaptions.flatMap((figure) => figure.images ?? []).map((src) => ({ src }))),
        suggestion:
          'Add alt text to the image, or a figcaption, so that something describes the figure',
      });
    }

    return pass(
      'images-figure-captions',
      described > 0
        ? `${every(figures.length, 'figure element')} ${agree(figures.length, 'has', 'have')} a figcaption, or an image that needs none`
        : `${every(figures.length, 'figure element')} ${agree(figures.length, 'has', 'have')} a proper figcaption`,
      { totalFigures: figures.length, ...(described > 0 && { withoutCaptionsButDescribed: described }) }
    );
  },
});
