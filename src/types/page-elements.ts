/**
 * What is read from the markup of one page: links, images, figures, icons.
 */

/**
 * Link information extracted from the page
 */
export interface LinkInfo {
  /** Link href attribute */
  href: string;
  /** Link text content */
  text: string;
  /** The alt text of the images in a link that has no text; search engines read it as the anchor */
  imageAlt?: string;
  /** Whether the link is internal or external */
  isInternal: boolean;
  /** Whether the link has nofollow rel attribute */
  isNoFollow: boolean;
  /** `rel` says `sponsored`; absent when it does not */
  isSponsored?: true;
  /** `rel` says `ugc`; absent when it does not */
  isUgc?: true;
  /** The link has no text of its own and holds an image; absent otherwise */
  isImage?: true;
  /**
   * Whether the anchor sits in site chrome (nav, header, footer) rather than
   * body copy. Absent on links built before this field existed.
   */
  inChrome?: boolean;
  /** HTTP status code if checked */
  statusCode?: number;
}

/**
 * Image information extracted from the page
 */
export interface ImageInfo {
  /** Image src attribute */
  src: string;
  /** Image alt attribute */
  alt: string;
  /** Whether alt attribute is present */
  hasAlt: boolean;
  /** Image width attribute */
  width?: string;
  /** Image height attribute */
  height?: string;
  /** Whether image is lazy loaded */
  isLazyLoaded: boolean;
  /**
   * The files common screens load by its `srcset` or `<picture>`, the widest
   * first; it names `src` too when one of them loads that. Absent when all
   * of them load `src`.
   */
  loaded?: string[];
}

/**
 * Invalid link information
 */
export interface InvalidLinkInfo {
  /** Raw href value */
  href: string;
  /** Reason it's invalid: 'empty' | 'javascript' | 'malformed' */
  reason: 'empty' | 'javascript' | 'malformed';
  /** Link text content */
  text: string;
  /** The element says it is a button (`role="button"`) */
  isButton?: true;
  /** A `#` link that is the one line of a table of contents leading to the top of the page */
  opensContents?: true;
}

/**
 * Special protocol link (tel:, mailto:)
 */
export interface SpecialLinkInfo {
  /** Protocol type */
  type: 'tel' | 'mailto';
  /** Raw href value */
  href: string;
  /** Extracted value (phone number or email) */
  value: string;
  /** Link text content */
  text: string;
  /** Whether format is valid */
  isValid: boolean;
  /** Validation issue if invalid */
  issue?: string;
}

/**
 * Figure element information
 */
export interface FigureInfo {
  /** Whether figure has a figcaption */
  hasFigcaption: boolean;
  /** Number of images inside the figure */
  imageCount: number;
  /** The figcaption text (if present) */
  captionText?: string;
  /** Addresses of those images */
  images?: string[];
}

/**
 * Inline SVG information
 */
export interface InlineSvgInfo {
  /** Size in bytes of the SVG markup */
  sizeBytes: number;
  /** Whether SVG has viewBox attribute */
  hasViewBox: boolean;
  /** Whether SVG has title element */
  hasTitle: boolean;
  /** Snippet of SVG for identification (first 100 chars) */
  snippet: string;
}

/**
 * Picture element information
 */
export interface PictureElementInfo {
  /** Whether picture has an img fallback */
  hasImgFallback: boolean;
  /** Number of source elements */
  sourceCount: number;
  /** The img src if present */
  imgSrc?: string;
  /** Source types defined (e.g., ['image/webp', 'image/avif']) */
  sourceTypes: string[];
  /** The first file its sources list, which names a picture without an img */
  firstSource?: string;
}

/** The encoding a page's text was read in, and what said so */
export interface PageEncoding {
  /** The encoding the text was read in, by its WHATWG name ("windows-1254") */
  name: string;
  /** What said so; `default` when nothing usable did */
  source: 'bom' | 'header' | 'meta' | 'default';
  /** A declared charset no browser knows, which was passed over */
  unknown?: string;
}
