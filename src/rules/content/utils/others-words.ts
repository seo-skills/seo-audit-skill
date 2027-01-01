/**
 * Text on a page that is not its own copy, for the rules that take a sign of a
 * mistake (a template's braces, lorem ipsum, broken characters) for one.
 */
import type { CheerioAPI } from 'cheerio';
import type { AnyNode } from 'domhandler';

/** Where readers write, whatever the site's system calls it */
const COMMENTS = '#comments, #disqus_thread, .comments-area, .comment-list, .commentlist, .comment-body, .comment-content, [id^="comment-" i], [class~="comment" i], [class~="comments" i], [class*="comment-text" i], [class*="comment_text" i], [itemprop~="comment"], [itemtype*="schema.org/Comment"]';
const QUOTED = 'blockquote, q, cite, samp, kbd';

/** The boxes that hold what readers wrote. One around the page's title or its main content is none: `<div class="comments open">` */
function commentBoxes($: CheerioAPI): AnyNode[] {
  return $(COMMENTS).toArray().filter((el) => !/^(?:html|body|main|code|span|i)$/.test(el.name) && $(el).find('h1, main, [role="main"]').length === 0);
}

/** The boxes that hold what readers wrote or the page quotes */
export const saidByOthers = ($: CheerioAPI): ReadonlySet<AnyNode> => new Set<AnyNode>([...commentBoxes($), ...$(QUOTED).get()]);

/** The boxes that hold what readers wrote */
export const saidByReaders = ($: CheerioAPI): ReadonlySet<AnyNode> => new Set<AnyNode>(commentBoxes($));

/** Whether the title or the H1 names a subject: on an article about it, its signs are what the article shows */
export function isNamedInTitle($: CheerioAPI, subject: RegExp): boolean {
  return [$('head > title').first().text(), $('h1').first().text()].some((text) => subject.test(text));
}
