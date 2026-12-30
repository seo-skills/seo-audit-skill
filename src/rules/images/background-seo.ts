import type { Element } from 'domhandler';
import type { AuditContext } from '../../types.js';
import type { CheerioAPI } from 'cheerio';
import { sourceFile } from '../../crawler/image-proxy.js';
import { baseUrlOf } from '../../crawler/url-filter.js';
import { inTemplate, isTinyCopy } from '../../crawler/image-source.js';
import { listed } from './markup.js';
import { defineRule, pass, warn, fail } from '../define-rule.js';
import { counted } from '../count.js';

interface BackgroundImageItem {
  /** HTML tag name */
  tag: string;
  /** The background-image URL extracted from the style */
  url: string;
  /** The file behind it, as an absolute address */
  file: string;
  /** Whether the element is in a semantically important container */
  isImportant: boolean;
  /** Whether it stands outside the page's content: in a menu, a sidebar, a filter to click */
  isBeside: boolean;
}

/** Tags that commonly contain important visual content */
const IMPORTANT_CONTAINERS = new Set([
  'header',
  'main',
  'article',
  'section',
  'hero',
  'banner',
]);

/** Maximum count before it becomes a fail */
const WARN_THRESHOLD = 2;
const FAIL_THRESHOLD = 5;

/** A declaration's value: a quoted address keeps the quotes, brackets and semicolons inside it */
const BACKGROUND = /(?:^|;)\s*background(?:-image)?\s*:((?:"[^"]*"|'[^']*'|\((?:"[^"]*"|'[^']*'|[^)"'])*\)|[^;("'])*)/gi;
/** Addresses that are no file of the page: an inline image, a browser extension's icon pasted with the text */
const NO_FILE = /^(?:data:|blob:|#|[a-z-]+-extension:)/i;

/** The first file a style draws as a background; a `data:` URI and a gradient are not files */
function backgroundUrl(style: string): string | null {
  for (const [, value] of style.matchAll(BACKGROUND)) {
    for (const [, double, single, plain] of value!.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)/gi)) {
      const url = (double ?? single ?? plain ?? '').trim();
      if (url && !NO_FILE.test(url)) return url;
    }
  }
  return null;
}

/**
 * The mark an editor leaves where a page can be linked to: an empty `<a id>`
 * that goes nowhere, with an anchor icon as its background (HubSpot, TinyMCE).
 */
function isEditorAnchor({ name, attribs, children }: Element): boolean {
  if (name !== 'a' || 'href' in attribs) return false;
  return 'data-hs-anchor' in attribs || /\bmce-?item-?anchor\b/i.test(attribs['class'] ?? '') || (children.length === 0 && !attribs['class'] && ('id' in attribs || 'name' in attribs));
}

/**
 * Elements whose background stands behind, or in for, what they show: an image
 * while it loads, a video, and a video player's cover until it is started.
 */
const SHOWS_ITS_OWN = new Set(['img', 'picture', 'video', 'lite-youtube', 'lite-vimeo']);

/**
 * Whether search loses nothing with the picture: its author hides it from
 * screen readers as decoration, it stands behind an image or in for a video,
 * it is the blurred or 1x1 copy a page shows while the real file loads, or the
 * page shows the same file as an `<img>` too.
 */
function losesNothing($: CheerioAPI, el: Element, url: string, shown: ReadonlySet<string>): boolean {
  return SHOWS_ITS_OWN.has(el.name) || isTinyCopy(url) || $(el).closest('[aria-hidden="true"]').length > 0 || shown.has(sourceFile(url));
}

const CONTENT = 'main, article, [role="main"]';
const BESIDE = 'nav, aside, footer, [role="navigation"], [role="complementary"], button, label, [role="button"], [role="option"], [role="radio"], [onclick]';

/**
 * Rule: Background Images SEO
 *
 * Detects important images loaded as CSS background images via inline styles.
 * Search engine crawlers cannot index background images because they are CSS
 * properties rather than HTML content. Important visual content (hero images,
 * product photos, article illustrations) should use <img> tags with alt text
 * to be discoverable by search engines and accessible to screen readers.
 *
 * A file counts once, however many elements show it: a "loading" picture behind
 * each of thirty products is one picture.
 *
 * Where all of them stand outside the page's content, as in a menu or a list
 * of filters, it warns at most. A page that marks no content (`<main>`,
 * `<article>`) says that only of what is in a menu, a sidebar or a control.
 *
 * This rule checks inline style attributes for `background-image` and `background`.
 * Note: External CSS background images cannot be detected through static HTML analysis.
 */
export const backgroundSeoRule = defineRule({
  id: 'images-background-seo',
  name: 'Background Images SEO',
  description: 'Checks for important images loaded as CSS background images (not crawlable by search engines)',
  category: 'images',
  weight: 5,
  run: (context: AuditContext) => {
    const { $ } = context;

    const found: BackgroundImageItem[] = [];
    let leftOut = 0;
    const shown = new Set(context.images.flatMap(({ src, loaded }) => [src, ...(loaded ?? [])]).map(sourceFile));

    const marksContent = $(CONTENT).length > 0;

    // `background-image`, and the `background` shorthand that sets it
    $('[style*="background" i]').each((_, el) => {
      const $el = $(el);
      const bgUrl = backgroundUrl($el.attr('style') || '');
      if (!bgUrl || isEditorAnchor(el) || inTemplate(el)) {
        return;
      }
      const file = URL.canParse(bgUrl, baseUrlOf(context)) ? new URL(bgUrl, baseUrlOf(context)).href : bgUrl;
      if (losesNothing($, el, file, shown)) {
        leftOut++;
        return;
      }
      const tag = el.tagName?.toLowerCase() || 'unknown';

      // Check if element is in an important container
      const isImportant =
        IMPORTANT_CONTAINERS.has(tag) ||
        $el.closest('header, main, article, section, [role="banner"], [role="main"]').length > 0;

      found.push({ tag, url: bgUrl, file, isImportant, isBeside: marksContent ? !isImportant : $el.closest(BESIDE).length > 0 });
    });

    if (found.length === 0) {
      return pass(
        'images-background-seo',
        leftOut > 0
          ? `No inline CSS background image that needs an <img>; ${leftOut} left out (hidden from screen readers as decoration, behind an <img> or in for a video, a small copy shown while the file loads, or a file the page also shows as an <img>)`
          : 'No inline CSS background images detected',
        { count: 0, ...(leftOut > 0 && { leftOutCount: leftOut }) }
      );
    }

    // Count important vs general background images
    const files = new Set(found.map((item) => item.file)).size;
    const importantCount = new Set(found.filter((item) => item.isImportant).map((item) => item.file)).size;

    const allBeside = found.every((item) => item.isBeside);

    const details = {
      totalCount: files,
      elementCount: found.length,
      ...(leftOut > 0 && { leftOutCount: leftOut }),
      importantCount,
      examples: listed(
        found.map((item) => ({
          tag: item.tag,
          url: item.url.length > 80 ? item.url.substring(0, 77) + '...' : item.url,
          isImportant: item.isImportant,
        }))
      ),
      recommendation: 'Use <img> tags with descriptive alt text for important visual content instead of CSS background-image',
    };

    if (files <= 1) {
      return pass(
        'images-background-seo',
        `Found ${files} inline CSS background image (minimal usage)`,
        details
      );
    }

    if (files > FAIL_THRESHOLD && !allBeside) {
      return fail(
        'images-background-seo',
        `Found ${files} inline CSS background images; significant visual content may be invisible to search engine crawlers`,
        details
      );
    }

    if (files >= WARN_THRESHOLD) {
      return warn(
        'images-background-seo',
        !allBeside
          ? `Found ${files} inline CSS background images; these are not indexable by search engines`
          : `Found ${files} inline CSS background images, none in the page's main content; search engines do not index them, which matters only for a picture you want found`,
        details
      );
    }

    return pass(
      'images-background-seo',
      `Found ${counted(files, 'inline CSS background image')} (minimal usage)`,
      details
    );
  },
});
