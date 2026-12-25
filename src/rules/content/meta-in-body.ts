import type { AuditContext } from '../../types.js';
import { defineRule, pass, fail } from '../define-rule.js';
import { movedFromHeadNote, outsideHead } from '../htmlval/head-source.js';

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
 * Critical issue - returns fail status.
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
      const content = $el.attr('content')?.substring(0, 50);
      issues.push({
        tag: attribute ? `<meta ${attribute}="${$el.attr(attribute)}">` : '<meta>',
        content: content ? `${content}${content.length >= 50 ? '...' : ''}` : undefined,
      });
    }

    // Icons written in <body>
    for (const el of links.writtenInBody) {
      const rel = ($(el).attr('rel') ?? '').trim().toLowerCase();
      if (rel !== 'icon' && rel !== 'shortcut icon') continue;
      issues.push({
        tag: `<link rel="${$(el).attr('rel')}">`,
        content: $(el).attr('href')?.substring(0, 50),
      });
    }

    const moved = metas.movedFromHead.length + links.movedFromHead.length;
    const note = moved > 0 ? { afterHeadBreak: movedFromHeadNote(context, moved, moved === 1 ? 'element' : 'elements') } : {};

    if (issues.length > 0) {
      return fail(
        'content-meta-in-body',
        `Found ${issues.length} meta element${issues.length > 1 ? 's' : ''} incorrectly placed in document body`,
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
