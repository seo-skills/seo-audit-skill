import type { CheerioAPI } from 'cheerio';
import type { AuditContext } from '../../types.js';
import { sharedInBody } from '../htmlval/head-source.js';

/**
 * Which attribute declared an Open Graph tag.
 *
 * The protocol (ogp.me) is built on RDFa and specifies `property=`. Writing
 * `<meta name="og:title">` instead is a common deviation, made by sites as
 * large as developer.mozilla.org, and the major unfurlers still read it. So a
 * `name=` tag is found and reported as a deviation, never treated as absent.
 */
export type OgAttribute = 'property' | 'name';

export interface OgTag {
  /** Trimmed content of the first matching element; undefined when empty */
  content: string | undefined;
  attribute: OgAttribute;
}

/**
 * Finds an Open Graph tag, preferring `property=` over `name=`.
 *
 * @returns The tag, or null when neither attribute declares it
 */
export function findOgTag($: CheerioAPI, key: string): OgTag | null {
  for (const attribute of ['property', 'name'] as const) {
    const element = $(`meta[${attribute}="${key}"]`).first();
    if (element.length > 0) {
      return { content: element.attr('content')?.trim() || undefined, attribute };
    }
  }
  return null;
}

/**
 * Whether a tag's value is a full http(s) URL, the only form every share
 * preview takes as it is. The URL parser also takes `https:card.png` and
 * `https:/card.png`, which a reader resolves against the page or drops.
 */
export function isFullHttpUrl(value: string): boolean {
  return /^https?:\/\/[^/]/i.test(value) && URL.canParse(value);
}

/**
 * Whether the document declares any `og:*` tag, by either attribute. A page
 * without one has made one choice, not four mistakes: social-og-title reports
 * the missing block, and the other Open Graph rules have nothing to judge.
 */
export function hasOpenGraphTags($: CheerioAPI): boolean {
  return $('meta')
    .toArray()
    .some((element) => /^og:/i.test(($(element).attr('property') || $(element).attr('name') || '').trim()));
}

/** The not-applicable message of an Open Graph rule on a page with no Open Graph tags */
export const NO_OPEN_GRAPH_TAGS = 'No Open Graph tags in <head>; social-og-title reports the missing block';

/** Message for a tag that is present but declared with `name=` */
export function nameAttributeMessage(label: string, key: string): string {
  return `${label} is present but declared as <meta name="${key}">; the Open Graph protocol specifies <meta property="${key}">`;
}

/** Whether Next.js streamed this page (`self.__next_f.push(…)`): it may write the page's metadata after `</head>` */
export const isNextStream = (context: Pick<AuditContext, 'html'>): boolean => context.html.includes('self.__next_f');

/** Why a tag in `<body>` of such a page is no proof that a share preview misses it (nextjs.org, generateMetadata, "Streaming metadata") */
export const STREAMED_METADATA =
  'Next.js streams metadata into <body> for browsers and sends it in <head> to the preview readers it knows, so this answer does not show what they get';

/** Whether a share tag stands only in `<body>` because the page was streamed */
export const isStreamedTag = (context: Pick<AuditContext, 'html' | '$'>, key: string): boolean => isNextStream(context) && sharedInBody(context, key);
