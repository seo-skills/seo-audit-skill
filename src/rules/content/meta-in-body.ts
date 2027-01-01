import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import { baseUrlOf } from '../../crawler/url-filter.js';
import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail } from '../define-rule.js';
import { agree, counted } from '../count.js';
import { movedFromHeadNote, outsideHead } from '../htmlval/head-source.js';

/**
 * What an element says, for finding its twin: the kind and name in any case,
 * the content as written but for the spaces around its separators and the
 * zeros of "1.0".
 */
function said({ name, attribs }: Element, base: string): string {
  if (name === 'link') {
    const href = (attribs['href'] ?? '').trim();
    return `icon ${href && URL.canParse(href, base) ? new URL(href, base).href : href}`;
  }
  const kind = ['name', 'http-equiv', 'charset'].find((attribute) => attribs[attribute] !== undefined) ?? '';
  const content = (attribs['content'] ?? '').replace(/\s+/g, ' ').replace(/ ?([,;=]) ?/g, '$1').replace(/(?<==)(\d+)\.0+(?=$|[,;])/g, '$1').trim();
  return `${kind} ${(attribs[kind] ?? '').trim().toLowerCase()} ${content}`;
}

/** "7 meta elements and 5 icon links": an icon is no meta element */
const namesOf = (metas: number, icons: number): string =>
  [metas > 0 && counted(metas, 'meta element'), icons > 0 && counted(icons, 'icon link')].filter(Boolean).join(' and ');

const isIcon = ({ attribs }: Element): boolean => /^(?:shortcut )?icon$/.test((attribs['rel'] ?? '').trim().toLowerCase());

/** What the head's own meta and icon elements say */
function saidInHead($: CheerioAPI, base: string): Set<string> {
  const own = ($('head meta, head link[rel]').toArray() as Element[]).filter((el) => el.name === 'meta' || isIcon(el));
  return new Set(own.map((el) => said(el, base)));
}

/**
 * Rule: Detect meta tags incorrectly placed in document body
 *
 * A <meta> element only takes effect inside <head>; in <body> nothing reads it.
 * This is often caused by incorrect HTML structure or dynamic rendering issues.
 *
 * Position is judged by where an element was written. One written in the head
 * source after something closed the head early is parsed into <body> as well,
 * but htmlval-invalid-head already charges that break, so it is noted here,
 * not counted. Elements another rule owns are left to it, so one mistake is
 * scored once: a canonical in <body> is core-canonical-outside-head's, a title
 * is htmlval-title-outside-head's, and an
 * og:* or twitter:* tag in <body> is missing for the share-preview rules.
 *
 * Critical issue - returns fail status. Where every one of them is a copy of an
 * element in <head> with the same content, as when a widget's whole document is
 * pasted into the page, nothing is lost: that warns, and asks to delete the copies.
 */
export const metaInBodyRule = defineRule({
  id: 'content-meta-in-body',
  name: 'Meta Tags in Body',
  description: 'Flags <meta> and icon elements written in <body>, where they have no effect',
  category: 'content',
  weight: 8,
  run: async (context: AuditContext) => {
    const { $ } = context;
    const issues: { tag: string; content?: string }[] = [];
    const metas = outsideHead(context, 'meta');
    const links = outsideHead(context, 'link');
    const base = baseUrlOf(context);
    const inHead = saidInHead($, base);
    let copies = 0;

    // <meta> written in <body>
    for (const el of metas.writtenInBody) {
      const $el = $(el);
      // Structured data, not document metadata: microdata allows <meta
      // itemprop> in flow content, and RDFa allows <meta property> there
      if ($el.attr('itemprop') !== undefined) continue;
      // (HTML+RDFa, section 5.1): a wiki's page properties, for example.
      if ($el.attr('property') !== undefined) continue;
      // Google reads a robots meta tag in <body> too (Google Search Central,
      // "Robots meta tag specifications")
      if (/^(?:robots|googlebot|bingbot)$/i.test(($el.attr('name') ?? '').trim())) continue;
      // Share tags: the og:* and twitter:* presence rules score one written in
      // <body> as missing, and social-tags-in-body names it
      if (/^(?:og|twitter):/i.test(($el.attr('name') ?? '').trim())) continue;

      const attribute = ['name', 'http-equiv', 'charset'].find(
        (attr) => $el.attr(attr) !== undefined
      );
      if (inHead.has(said(el, base))) copies++;
      const content = $el.attr('content')?.substring(0, 50);
      issues.push({
        tag: attribute ? `<meta ${attribute}="${$el.attr(attribute)}">` : '<meta>',
        content: content ? `${content}${content.length >= 50 ? '...' : ''}` : undefined,
      });
    }

    const metaCount = issues.length;
    // Icons written in <body>
    for (const el of links.writtenInBody) {
      if (!isIcon(el)) continue;
      if (inHead.has(said(el, base))) copies++;
      issues.push({
        tag: `<link rel="${$(el).attr('rel')}">`,
        content: $(el).attr('href')?.substring(0, 50),
      });
    }

    const moved = metas.movedFromHead.length + links.movedFromHead.length;
    const note = moved > 0 ? { afterHeadBreak: movedFromHeadNote(context, moved, moved === 1 ? 'element' : 'elements') } : {};

    const found = namesOf(metaCount, issues.length - metaCount);

    if (issues.length > 0 && copies === issues.length) {
      return warn(
        'content-meta-in-body',
        `${found} in the document body ${agree(copies, 'repeats one', 'repeat ones')} <head> already has`,
        {
          issues,
          ...note,
          impact: 'Nothing is lost, because the ones in <head> count; the copies in <body> have no effect',
          recommendation: 'Delete the copies in <body>. They often come with a widget or a template pasted in as a whole document.',
        }
      );
    }

    if (issues.length > 0) {
      return fail(
        'content-meta-in-body',
        `Found ${found} incorrectly placed in document body`,
        {
          issues,
          ...note,
          impact:
            'A <meta> element only takes effect inside <head>, so these signals are lost',
          recommendation:
            'Move the meta tags and icon links to the <head> section. Check for HTML template errors or dynamic rendering issues.',
        }
      );
    }

    return pass(
      'content-meta-in-body',
      'All meta elements are correctly placed in document head',
      {
        checkedElements: ['<meta>', '<link rel="icon">'],
        ...note,
      }
    );
  },
});
