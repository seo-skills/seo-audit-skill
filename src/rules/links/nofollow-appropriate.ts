import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { baseUrlOf } from '../../crawler/url-filter.js';
import { agree, counted } from '../count.js';

/**
 * The rel tokens written on each link, keyed by the resolved URL the link
 * list uses. A URL linked twice gets the tokens of both anchors.
 */
function relTokensByHref(context: AuditContext): Map<string, Set<string>> {
  const tokens = new Map<string, Set<string>>();
  context.$('a[href][rel]').each((_, el) => {
    const node = context.$(el);
    let href: string;
    try {
      href = new URL(node.attr('href')!.trim(), baseUrlOf(context)).href;
    } catch {
      return;
    }
    const set = tokens.get(href) ?? new Set<string>();
    for (const token of (node.attr('rel') ?? '').toLowerCase().split(/\s+/)) if (token) set.add(token);
    tokens.set(href, set);
  });
  return tokens;
}

/**
 * The words a page uses to label a paid link. "Partner", "paid plan" or
 * "advertising" in a link's text names its topic.
 */
const PAID_LABEL = /\b(?:affiliate link|paid (?:link|placement)|advertorial)\b|(?:^|[([])\s*paid partnership\s*(?:$|[)\]:]|with\b)/;

/**
 * "Sponsored" is a label at the start of the text, or after it in brackets or
 * behind a colon or a dash. Within a sentence it says who paid for something
 * else ("state-sponsored", "sponsored by the bank" in lower case), and before
 * a word such as "projects" it is the name of an office or of research.
 */
const SPONSORED_LABEL =
  /^[\s([]*(?:(?:Sponsored|SPONSORED)\b(?!\s+(?:[Pp]rojects?|[Pp]rogram(?:me)?s?|[Ss]tud(?:y|ies)|[Rr]esearch|[Aa]ctivities)\b)|sponsored(?:\s+(?:post|link|content))?[\s)\]]*(?:$|:))|[([]\s*[Ss]ponsored(?:\s+\w+)?\s*[)\]]\s*$|(?:[:|·]|\s[-–—])\s*[Ss]ponsored\s*$/;

/**
 * Whether a link whose whole text is "sponsored" stands within a sentence, as
 * its verb: "We have <a>sponsored</a> many events". A word of the sentence is on
 * both sides, in the link's own line of text. "This post is sponsored by" says
 * that the page is paid for, and a name beside the word may be who paid. Before
 * a noun it is a label too: "a <a>sponsored</a> post", "contains <a>sponsored</a> links".
 */
const BEFORE_NOUN = /(?<!\p{L})(?:is|are|was|were|be|been|being|an?|the|this|these|our|your|some|any|all|no|contains?|includes?|with|of|for)\s+$/iu;
const PAID_FOR = /^\s+(?:by|posts?|links?|contents?|articles?|reviews?|stor(?:y|ies)|placements?|ads?|adverts?|advertisements?|listings?|messages?|sections?|features?|partnerships?|products?|results?|videos?|episodes?)(?!\p{L})/iu;

function isVerbInSentence(context: AuditContext, link: { href: string; text: string }): boolean {
  if (link.text.trim() !== 'sponsored') return false;
  const { $ } = context;
  const same = $('a[href]').toArray().filter((el) => {
    const href = $(el).attr('href')!.trim();
    return $(el).text().trim() === 'sponsored' && URL.canParse(href, baseUrlOf(context)) && new URL(href, baseUrlOf(context)).href === link.href;
  });
  return (
    same.length > 0 &&
    same.every((el) => {
      const before = el.prev?.type === 'text' ? el.prev.data : '';
      const rest = $(el.parent!).contents().toArray();
      const following = rest.slice(rest.indexOf(el) + 1);
      const after = following.map((node) => $(node).text()).join('');
      // Links beside each other are no sentence: some of it is the line's own text
      if (!following.some((node) => node.type === 'text' && /\p{L}/u.test(node.data))) return false;
      return /\p{L}\s+$/u.test(before) && !BEFORE_NOUN.test(before) && /^\s+\p{Ll}/u.test(after) && !PAID_FOR.test(after);
    })
  );
}

/**
 * The same in the other languages the link texts are read in. "Reklam" (advertising)
 * and "Anzeige" (ad, but also display) name a topic as often, so they count
 * only as a label with a colon at the start of the text.
 */
const PAID_LABEL_ELSEWHERE =
  /^\s*(?:reklam|anzeige)\s*:|(?<!\p{L})(?:sponsorlu (?:bağlantı|içerik)|gesponsert(?:e[rsnm]?)?|sponsorisée?s?|patrocinad[oa]s?|sponsorizzat[oaie])(?!\p{L})/u;

/**
 * Rule: Check nofollow used appropriately (external links)
 *
 * Google asks for `rel="sponsored"` on paid links and `rel="ugc"` on links
 * written by users; `nofollow` is accepted for both but is the generic hint
 * (Google Search Central, "Qualify your outbound links to Google"). A link
 * carrying any of the three is therefore marked correctly. An internal nofollow
 * link is links-nofollow-internal's finding.
 */
export const nofollowAppropriateRule = defineRule({
  id: 'links-nofollow-appropriate',
  name: 'Nofollow Used Appropriately',
  description: 'Checks that external links labelled as paid carry rel="sponsored" or nofollow',
  category: 'links',
  weight: 1,
  run: async (context: AuditContext) => {
    const { links } = context;
    const issues: Array<{ href: string; text: string; issue: string }> = [];
    const relByHref = relTokensByHref(context);

    for (const link of links) {
      const rel = relByHref.get(link.href);
      const qualified = link.isNoFollow || rel?.has('sponsored') === true || rel?.has('ugc') === true;

      // Check for external links without nofollow, sponsored or ugc that might be suspicious
      if (!link.isInternal && !qualified) {
        // Check if link text contains suspicious patterns (ads, sponsored)
        const text = link.text.toLowerCase();
        if (PAID_LABEL.test(text) || (SPONSORED_LABEL.test(link.text) && !isVerbInSentence(context, link)) || PAID_LABEL_ELSEWHERE.test(text)) {
          issues.push({
            href: link.href,
            text: link.text,
            issue: 'Potentially sponsored external link without rel="sponsored" or nofollow',
          });
        }
      }
    }

    if (issues.length > 0) {
      return warn(
        'links-nofollow-appropriate',
        `${counted(issues.length, 'external link')} labelled as paid ${agree(issues.length, 'has', 'have')} no rel="sponsored" or nofollow`,
        {
          issueCount: issues.length,
          issues: issues.slice(0, 10), // Limit to first 10
          suggestion:
            'Mark paid links rel="sponsored" (nofollow also works)',
        }
      );
    }

    return pass(
      'links-nofollow-appropriate',
      'Nofollow attributes appear to be used appropriately',
      {
        totalLinks: links.length,
        externalNofollow: links.filter((l) => !l.isInternal && l.isNoFollow).length,
        internalNofollow: links.filter((l) => l.isInternal && l.isNoFollow).length,
      }
    );
  },
});
