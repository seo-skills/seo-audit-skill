import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, notMeasured } from '../define-rule.js';
import { headTags$ } from '../htmlval/head-source.js';
import { baseUrlOf } from '../../crawler/url-filter.js';

const ID = 'social-twitter-attribute';

/** A full http(s) URL, the only form every card reader takes as is */
function isFullHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

function resolve(value: string, base: string): string | undefined {
  try {
    return new URL(value, base).href;
  } catch {
    return undefined;
  }
}

/**
 * Rule: twitter:* tags use name=, and twitter:image is a full URL
 *
 * X's card markup is `<meta name="twitter:card">`. Written with `property=`,
 * the Open Graph attribute, X still reads it, but other consumers of the
 * card markup may not. The mirror of how Open Graph tags written with
 * `name=` are reported.
 *
 * `twitter:image` is the address the card reader fetches. X's cards
 * documentation gives it as a URL, and the Open Graph protocol (ogp.me),
 * which card readers fall back to, defines image values as URLs. A relative
 * path such as `/img/card.png` only works for a reader that resolves it
 * against the page, so the card can show without its image.
 */
export const twitterAttributeRule = defineRule({
  id: ID,
  name: 'Twitter Card Markup',
  description: 'Checks that twitter:* tags are declared with name=, and that twitter:image is a full http(s) URL',
  category: 'social',
  weight: 1,
  advisory: true,
  run: (context: AuditContext) => {
    // Only tags written in <head> count
    const $ = headTags$(context);
    const withName = $('meta[name^="twitter:" i]').length;
    const withProperty = $('meta[property^="twitter:" i]')
      .map((_, el) => ($(el).attr('property') ?? '').toLowerCase())
      .get();
    if (withName + withProperty.length === 0) {
      return notMeasured(ID, 'No Twitter card tags on this page', undefined, 'not-applicable');
    }

    const image = $('meta[name="twitter:image" i], meta[property="twitter:image" i], meta[name="twitter:image:src" i]')
      .first()
      .attr('content')
      ?.trim();
    const imageNotFull = image !== undefined && image !== '' && !isFullHttpUrl(image);

    const problems: string[] = [];
    if (withProperty.length > 0) problems.push(`${withProperty.join(', ')} declared with property= instead of name=`);
    if (imageNotFull) problems.push(`twitter:image "${image.slice(0, 200)}" is not a full URL`);
    if (problems.length === 0) {
      return pass(ID, 'Twitter card tags are declared with name=, and any twitter:image is a full URL', { tags: withName });
    }
    return warn(ID, problems.join('; '), {
      ...(withProperty.length > 0 && { properties: withProperty }),
      ...(imageNotFull && { twitterImage: image.slice(0, 200), resolvesTo: resolve(image, baseUrlOf(context)) }),
      recommendation: 'Write Twitter card tags as <meta name="twitter:..." content="...">, with twitter:image as a full https:// URL.',
    });
  },
});
