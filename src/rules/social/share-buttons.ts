import type { CheerioAPI } from 'cheerio';
import type { AuditContext } from '../../types.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import type { AnyNode } from 'domhandler';
import { isCertainArticle } from '../content/certain-article.js';
import { isDocumentationUrl, isHelpUrl } from '../content/page-kind.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';

/**
 * Common social sharing URL patterns and selectors
 */
const SHARE_PATTERNS = [
  // URL-based sharing links
  // facebook.com/share/19vRfPzFEt/ is the short address of a profile or a post, not a share dialog
  { platform: 'Facebook', pattern: /facebook\.com\/share(?!\/\w)/i },
  { platform: 'Facebook', pattern: /facebook\.com\/sharer/i },
  { platform: 'Twitter/X', pattern: /twitter\.com\/intent\/tweet/i },
  { platform: 'Twitter/X', pattern: /twitter\.com\/share/i },
  { platform: 'Twitter/X', pattern: /x\.com\/intent\/tweet/i },
  { platform: 'Twitter/X', pattern: /\/\/(?:www\.)?(?:twitter|x)\.com\/home\/?\?(?:.*&)?status=/i },
  // /share, /shareArticle, /sharing/share-offsite and the older /cws/share
  { platform: 'LinkedIn', pattern: /linkedin\.com\/(?:cws\/)?(?:share|sharing)/i },
  { platform: 'Pinterest', pattern: /pinterest\.com\/pin\/create/i },
  { platform: 'Reddit', pattern: /reddit\.com\/submit/i },
  // With a phone number it opens a chat with the business, which shares nothing
  { platform: 'WhatsApp', pattern: /wa\.me\/\?(?:.*&)?text=/i },
  { platform: 'WhatsApp', pattern: /whatsapp(?:\.com|:)\/{1,2}send(?!.*[?&]phone=\+?\d)/i },
  { platform: 'Telegram', pattern: /t\.me\/share/i },
  { platform: 'Telegram', pattern: /telegram\.me\/share/i },
  { platform: 'Email', pattern: /mailto:\?.*subject=/i },
];

/** Widgets known by name: a script fills them, so an empty one counts */
const WIDGETS = '.addthis_toolbox, .addtoany_share, .addtoany_shortcode, [class*="addtoany"], [class*="sharethis"], [data-social-share]';

/** A class, id or label that names sharing, as a word of its own: `share-btn`, `SocialShare`, not `slideshare` or `shareholder` */
const SHARE_WORD = /(?:^|[^\p{L}])(?:share|sharing|sharer|payla[sş])(?:$|[^\p{L}])/iu;
/** An id made from the name of a setting, as API references write for each field: `body-is-image-sharing-enabled` */
const SETTING_ID = /(?:^|-)(?:is|has|can|allow|enable|disable)-(?:.*-)?(?:share|sharing|sharer|payla[sş])(?:-|$)/iu;
const CONTROL = 'a, button, [role="button"], [onclick]';
/**
 * Where the word names something else: an icon of a sprite, a heading and its
 * anchor link, and PhotoSwipe, the lightbox of WooCommerce and others, whose
 * share button shares a photo while the lightbox is open.
 */
const NOT_A_WIDGET = 'svg, h1, h2, h3, h4, h5, h6, .pswp';
const HIDDEN = '[hidden], template, noscript';

function namesSharing($: CheerioAPI, el: AnyNode): boolean {
  const $el = $(el);
  if ($el.attr('data-share') !== undefined) return true;
  // What the site's script finds its buttons by: `data-selector="custom-share-link"`, `<button data-social-sharing-x>`
  const split = (name: string): string => name.replace(/([a-z])([A-Z])/g, '$1-$2').replace(/_/g, '-');
  const hooks = [$el.attr('data-selector'), $el.attr('data-behavior'), ...($el.is(CONTROL) ? Object.keys($el.attr() ?? {}).filter((name) => name.startsWith('data-')) : [])];
  if (hooks.some((name) => name !== undefined && SHARE_WORD.test(split(name)) && !SETTING_ID.test(split(name)))) return true;
  // The id of a section is its anchor: `<section id="sharing-data">`
  const id = $el.is(`div, ul, nav, aside, ${CONTROL}`) ? $el.attr('id') : undefined;
  const [className, idName] = [$el.attr('class'), id].map((name) => name && split(name));
  return [className, idName !== undefined && SETTING_ID.test(idName) ? undefined : idName, $el.attr('aria-label')].some((name) => name !== undefined && SHARE_WORD.test(name));
}

/**
 * The share widget a page carries besides plain share links: `shown` when it
 * has a control a visitor can use, `unclear` when the HTML only has an empty
 * container or a hidden button that a script may fill or show.
 */
function findShareWidget($: CheerioAPI): 'shown' | 'unclear' | undefined {
  if ($(WIDGETS).length > 0) return 'shown';
  let found: 'shown' | 'unclear' | undefined;
  for (const el of $(`body :is([class], [id], [aria-label], [data-share], [data-selector], [data-behavior], ${CONTROL})`).toArray()) {
    const $el = $(el);
    if (!namesSharing($, el) || $el.is('script, style') || $el.closest(NOT_A_WIDGET).length > 0) continue;
    const controls = $el.is(CONTROL) ? $el : $el.find(CONTROL);
    if (controls.toArray().some((control) => $(control).closest(HIDDEN).length === 0)) return 'shown';
    if (controls.length > 0 || $el.text().trim() === '') found = 'unclear';
  }
  return found;
}

/**
 * Whether the page is a WordPress "page" (`<body class="page page-id-12">`),
 * the type for landing, account and archive pages. SEO plugins mark those up
 * as an Article with a publication time all the same.
 */
function isWordPressPage($: CheerioAPI): boolean {
  return /(?:^|\s)page-id-\d+(?:\s|$)/.test($('body').attr('class') ?? '');
}

/**
 * Rule: share buttons on articles (advisory: a site may do without them)
 *
 * Detects common social sharing mechanisms including:
 * - Direct share URLs (Facebook, Twitter, LinkedIn, etc.)
 * - Share button widgets (AddThis, ShareThis, AddToAny)
 * - Custom share button patterns
 */
export const shareButtonsRule = defineRule({
  id: 'social-share-buttons',
  name: 'Social Share Buttons',
  description: 'Looks for share buttons on articles',
  category: 'social',
  weight: 1,
  advisory: true,
  run: async (context: AuditContext) => {
    const { $ } = context;

    const detectedPlatforms = new Set<string>();
    const shareLinks: string[] = [];

    // Check all links for share URL patterns
    $('a[href]').each((_, el) => {
      const href = $(el).attr('href') || '';
      for (const { platform, pattern } of SHARE_PATTERNS) {
        if (pattern.test(href)) {
          detectedPlatforms.add(platform);
          if (shareLinks.length < 10) {
            shareLinks.push(href);
          }
          break;
        }
      }
    });

    const widget = findShareWidget($);
    const hasShareContainer = widget === 'shown';

    // Check for common share button scripts
    const hasShareScript = $('script[src]').toArray().some((el) => {
      const src = $(el).attr('src') || '';
      return /addthis|sharethis|addtoany|socialshare/i.test(src);
    });

    const platformCount = detectedPlatforms.size;
    const platforms = Array.from(detectedPlatforms);

    // Has explicit share links
    if (platformCount >= 2) {
      return pass(
        'social-share-buttons',
        `Found share buttons for ${platformCount} platforms: ${platforms.join(', ')}`,
        {
          hasShareButtons: true,
          platformCount,
          platforms,
          shareLinks: shareLinks.slice(0, 5),
        }
      );
    }

    // Has share container or script but no detected links
    if (hasShareContainer || hasShareScript) {
      return pass(
        'social-share-buttons',
        'Social sharing widget detected',
        {
          hasShareButtons: true,
          hasShareContainer,
          hasShareScript,
          platforms,
        }
      );
    }

    // Nothing is asked of a page that is no article for certain, and a page of a help center needs none at all
    const isHelp = isHelpUrl(finalUrlOf(context));
    const isArticle = isCertainArticle($, finalUrlOf(context)) && !isWordPressPage($) && !isDocumentationUrl(finalUrlOf(context));
    if (platformCount === 1 && isArticle && !isHelp) {
      return warn(
        'social-share-buttons',
        `Only found share button for ${platforms[0]}. Consider adding more platforms (Facebook, Twitter/X, LinkedIn)`,
        {
          hasShareButtons: true,
          platformCount,
          platforms,
          limitedPlatforms: true,
        }
      );
    }

    if (!isArticle || isHelp) {
      return notMeasured('social-share-buttons', isArticle ? 'A page of a help center, so it needs no share buttons' : 'Nothing says for certain that this page is an article, so no share buttons are asked of it', { hasShareButtons: platformCount > 0 }, 'not-applicable');
    }

    if (widget === 'unclear') {
      return notMeasured(
        'social-share-buttons',
        'The HTML has only an empty or hidden share element, which a script may fill or show',
        { hasShareButtons: false },
        'could-not-verify'
      );
    }

    // No share buttons found
    return warn(
      'social-share-buttons',
      'This check recognises no share buttons on this article',
      {
        hasShareButtons: false,
        platformCount: 0,
        suggestion: 'Add share buttons for Facebook, Twitter/X, and LinkedIn',
      }
    );
  },
});
