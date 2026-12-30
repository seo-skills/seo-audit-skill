import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';
import { googleRobotsText, isNoindex } from '../../pages/indexability.js';
import { counted } from '../count.js';

const ID = 'core-preview-directives';

/**
 * The directives that change how a result looks rather than whether the page
 * is indexed, as Google Search Central documents them ("Robots meta tag,
 * data-nosnippet, and X-Robots-Tag specifications"). Matched in the raw text,
 * so `max-image-preview: none` with a space is read as one directive.
 */
const PREVIEW_DIRECTIVES: Array<{ pattern: RegExp; label: (match: RegExpExecArray) => string }> = [
  { pattern: /\bmax-image-preview\s*:\s*([a-z]+)/gi, label: (m) => `max-image-preview:${m[1].toLowerCase()}` },
  { pattern: /\bmax-video-preview\s*:\s*(-?\d+)/gi, label: (m) => `max-video-preview:${m[1]}` },
  { pattern: /\bnotranslate\b/gi, label: () => 'notranslate' },
  { pattern: /\bindexifembedded\b/gi, label: () => 'indexifembedded' },
];

/**
 * Rule: list the directives that shape this page's search result
 *
 * Image and video preview limits, `notranslate`, `indexifembedded` and
 * `data-nosnippet` are easy to set once in a template and forget. This lists
 * the ones Google reads for the page. Only `max-image-preview:none` warns:
 * it stops any image preview (on a page Google may index), and Google's Discover guidance asks for large
 * images enabled with `max-image-preview:large` (Google Search Central,
 * "Discover and your website").
 */
export const previewDirectivesRule = defineRule({
  id: ID,
  name: 'Search Preview Directives',
  description: 'Lists the robots directives that shape how the result is shown, and warns when image previews are turned off',
  category: 'core',
  weight: 2,
  advisory: true,
  run: (context: AuditContext) => {
    const { $ } = context;
    const sources = googleRobotsText(context).filter((source) => source.text.trim() !== '');
    const nosnippet = $('[data-nosnippet]');
    if (sources.length === 0 && nosnippet.length === 0) {
      return notMeasured(ID, 'No robots directives for Google and no data-nosnippet on this page', undefined, 'not-applicable');
    }

    const found: Array<{ directive: string; source: 'meta' | 'header' }> = [];
    for (const { source, text } of sources) {
      for (const { pattern, label } of PREVIEW_DIRECTIVES) {
        for (const match of text.matchAll(pattern)) {
          const directive = label(match as RegExpExecArray);
          if (!found.some((f) => f.directive === directive && f.source === source)) found.push({ directive, source });
        }
      }
    }
    const elements = [...new Set(nosnippet.map((_, el) => (el as { tagName?: string }).tagName?.toLowerCase() ?? '').get())].filter(Boolean);
    const details = {
      directives: found,
      ...(nosnippet.length > 0 && { dataNosnippet: { count: nosnippet.length, elements } }),
    };

    const listed = [...new Set(found.map((f) => f.directive)), ...(nosnippet.length > 0 ? [`data-nosnippet on ${counted(nosnippet.length, 'element')}`] : [])];
    if (found.some((f) => f.directive === 'max-image-preview:none')) {
      // Out of the index, the page has no result to show an image in. `indexifembedded` puts its content back in one
      if (isNoindex(context) && !found.some((f) => f.directive === 'indexifembedded')) {
        return notMeasured(ID, 'max-image-preview:none changes nothing here: the page is noindex, so Google shows no result for it', details, 'not-applicable');
      }
      return warn(ID, 'max-image-preview:none tells Google to show no image preview for this page, so it cannot show a large image in Discover', {
        ...details,
        recommendation: 'Use max-image-preview:large unless the images must not appear in previews.',
      });
    }
    if (listed.length === 0) {
      return pass(ID, 'No preview limits are set: Google may show the default snippet, image and video previews', details);
    }
    return pass(ID, `Preview directives in effect: ${listed.join(', ')}`, details);
  },
});
