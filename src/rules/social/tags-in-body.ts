import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';
import { headLayout, shareKey } from '../htmlval/head-source.js';
import { agree, counted, every } from '../count.js';
import { STREAMED_METADATA, isNextStream } from './open-graph.js';

const ID = 'social-tags-in-body';

/** How many misplaced tags the details list */
const SAMPLE_LIMIT = 10;

/**
 * Rule: share tags written in <body>
 *
 * Open Graph and Twitter card tags are page metadata, read from <head> (the
 * Open Graph protocol, ogp.me, places its <meta> tags "in the <head> of your
 * web page"). A tag written in <body>, often by a widget or a page builder
 * block, does not set the preview, and the presence rules no longer count it.
 * This note names each one, so the reason a preview is missing is visible.
 *
 * A page streamed by Next.js is told apart: the framework writes the tags in
 * `<body>` for browsers only.
 *
 * Advisory: it never moves the score, and its worst result is a warning. A
 * tag written in the head after something that closed the head early is not
 * listed here; htmlval-invalid-head reports that.
 */
export const tagsInBodyRule = defineRule({
  id: ID,
  name: 'Share Tags Written in Body',
  description: 'Notes og:* and twitter:* meta tags written in <body>, where share previews do not read them',
  category: 'social',
  weight: 1,
  advisory: true,
  run: (context: AuditContext) => {
    const layout = headLayout(context);
    const inHead = layout.tags.filter((tag) => shareKey(tag) !== null).length;
    const inBody = layout.bodyShareTags;

    if (inHead === 0 && inBody.length === 0) {
      return notMeasured(ID, 'No Open Graph or Twitter tags on this page', undefined, 'not-applicable');
    }
    if (inBody.length === 0) {
      return pass(ID, `${every(inHead, 'Open Graph and Twitter tag')} ${inHead === 1 ? 'is' : 'are'} written in <head>`, { inHead });
    }

    const keys = [...new Set(inBody.map((tag) => shareKey(tag)!))];
    const headKeys = new Set(layout.tags.map(shareKey));
    const copies = keys.filter((key) => headKeys.has(key));
    const streamed = isNextStream(context);
    const written = `${counted(inBody.length, 'Open Graph or Twitter tag')} ${agree(inBody.length, 'is', 'are')} written in <body>`;
    return warn(
      ID,
      streamed ? `${written} of this answer: ${keys.join(', ')}. ${STREAMED_METADATA}` : `${written}, where share previews do not read them: ${keys.join(', ')}`,
      {
        inHead,
        inBody: inBody.length,
        tags: inBody.slice(0, SAMPLE_LIMIT).map((tag) => ({
          key: shareKey(tag),
          line: context.html.slice(0, tag.start).split('\n').length,
        })),
        ...(copies.length > 0 && copies.length < keys.length && { alreadyInHead: copies }),
        recommendation: streamed
          ? 'Test the page with a preview debugger. If a reader you need does not get the tags, add it to htmlLimitedBots in the Next.js configuration.'
          : copies.length === 0
            ? 'Move these <meta> tags into <head>, next to the page title.'
            : copies.length === keys.length
              ? 'Delete these <meta> tags: <head> already has each of them, and moving them would write it twice.'
              : 'Delete those that <head> already has, and move the others into <head>, next to the page title.',
      }
    );
  },
});
