import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { agree, counted } from '../count.js';

/** Inline styles that remove text from view. Stylesheets are not fetched. */
const HIDDEN_STYLE =
  /display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0(?![.\d])|text-indent\s*:\s*-\d{3,}px|opacity\s*:\s*0(?:\.0+)?(?![.\d])/i;

/** Screen-reader utilities and UI that is hidden on purpose. */
const EXEMPT =
  /(?:^|\s)(?:sr-only|visually-hidden|screen-reader-text|screen-reader-only|visuallyhidden)(?:\s|$)|cookie|consent|gdpr|banner|modal|dialog|popup|drawer|offcanvas|submenu/i;

/** The panels of a tab set or an accordion: a click shows them */
const PANEL = '[role="tabpanel"], [class*="tab-pane"], [class*="tabpanel"], [class*="tab-content"], [class*="tab-group"], [class*="accordion"], [class*="collapse"], details';

/** Transparent until a script fades it in: Webflow, AOS and Framer mark such elements */
const FADES_IN = '[data-w-id], [data-aos], [data-framer-appear-id], [style*="transform"], [style*="will-change"]';
const ONLY_TRANSPARENT = /opacity\s*:\s*0/i;
const REMOVED = /display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0(?![.\d])|text-indent\s*:\s*-\d{3,}px/i;

/** Ignore short labels. Cloaking that matters is a block of text. */
const MIN_CHARS = 80;

const SAMPLE_LIMIT = 3;

/** Text no reader is meant to miss: a script, and code whose viewer shows one file at a time */
const NOT_COPY = 'script, style, noscript, template, textarea, pre, code';

/** The choices of a filter or a form: a button opens them, and none is writing */
const CHOICES = 'select, option, datalist, button, label:has(input), label:has(select)';

/** A closed panel of the menu: links in the site's header. Words that are no links are still reported */
function isMenuPanel($: CheerioAPI, el: Element): boolean {
  if ($(el).closest('header, [role="banner"]').length === 0 || $(el).closest('main, [role="main"], article').length > 0) return false;
  // The template of its headlines is no text
  const node = $(el).clone();
  node.find(NOT_COPY).remove();
  const words = (text: string): number => text.split(/\s+/).filter(Boolean).length;
  const items = 'nav, a, h1, h2, h3, h4, h5, h6, button';
  const headingsAndLinks = node.find(items).filter((_, item) => $(item).parentsUntil(node, items).length === 0);
  const named = headingsAndLinks.toArray().reduce((total, item) => total + words($(item).text()), 0);
  return node.find('nav, a[href]').length >= 1 && named >= words(node.text()) * 0.8;
}

/** The whole of a title the page shows, cut short where it is long: "World health statistics 2026: monitoring..." beside its full wording */
function isFullTitle($: CheerioAPI, el: Element, text: string): boolean {
  return $(el)
    .siblings()
    .toArray()
    .some((shown) => {
      if (HIDDEN_STYLE.test($(shown).attr('style') ?? '')) return false;
      const start = $(shown).text().replace(/\s+/g, ' ').trim();
      return start === text || (/(?:\.\.\.|…)$/.test(start) && start.length >= 20 && text.startsWith(start.replace(/[\s.…]+$/, '')));
    });
}

/**
 * Rule: Text hidden with an inline style
 *
 * Text a crawler reads and a visitor cannot see is the pattern Google's
 * hidden-text spam policy describes. Only inline styles are visible here.
 * Navigation, dialogs, tab panels, entrance animations and screen-reader
 * classes are exempt.
 */
export const hiddenTextRule = defineRule({
  id: 'content-hidden-text',
  name: 'Hidden Text',
  description:
    'Checks for long text hidden with an inline style, excluding navigation, dialogs, and screen-reader text',
  category: 'content',
  weight: 6,
  run: (context: AuditContext) => {
    const { $ } = context;
    const samples: string[] = [];

    $('[style]').each((_, el) => {
      if (samples.length >= SAMPLE_LIMIT) return;
      const node = $(el);
      const style = node.attr('style') || '';
      if (!HIDDEN_STYLE.test(style)) return;
      if (node.closest('script, style, noscript, svg, template, nav, [role="navigation"], [role="dialog"], [role="menu"]').length) {
        return;
      }
      if (node.parents('[style]').toArray().some((parent) => HIDDEN_STYLE.test($(parent).attr('style') || ''))) {
        return;
      }
      const classAndId = `${node.attr('class') || ''} ${node.attr('id') || ''}`;
      if (EXEMPT.test(classAndId) || node.closest(PANEL).length) return;
      if (ONLY_TRANSPARENT.test(style) && !REMOVED.test(style) && node.is(FADES_IN)) return;

      if (isMenuPanel($, el)) return;

      const left = `${NOT_COPY}, ${CHOICES}`;
      const copy = node.is(left) ? '' : node.find(left).length > 0 ? node.clone().find(left).remove().end().text() : node.text();
      const text = copy.replace(/\s+/g, ' ').trim();
      if (text.length < MIN_CHARS) return;
      if (isFullTitle($, el, text)) return;
      samples.push(text.slice(0, 120));
    });

    if (samples.length === 0) {
      return pass('content-hidden-text', 'No long text hidden with an inline style', {
        samples: [],
      });
    }

    return warn(
      'content-hidden-text',
      `${counted(samples.length, 'block')} of text ${agree(samples.length, 'is', 'are')} hidden with an inline style`,
      {
        samples,
        recommendation:
          'Remove text that is hidden from visitors. Screen-reader text should use a dedicated class such as sr-only, which this rule ignores.',
      }
    );
  },
});
