/**
 * What an audit's links can be asked, by name: shared by the commands, the
 * API and the UI, so it imports nothing that needs Node.
 */
import { PageQueryError } from './page-explorer-model.js';

/** `link` has text, `image` is an anchor whose content is an image; the other two are the page's canonical and its redirect */
export const LINK_TYPES = ['link', 'image', 'canonical', 'redirect'] as const;
export type LinkType = (typeof LINK_TYPES)[number];

/**
 * What is known of a linked URL. `broken`: it answered 4xx or 5xx, its domain
 * does not resolve, it refuses connections, or it redirects in a loop. On
 * another site only an answer that says "gone" counts (404, 410, 5xx): a 403
 * or 429 there is a bot wall as often as not, so it is `unverified`, as is a
 * URL that gave no answer in time. A mail address Cloudflare hid is
 * `not-checked`: the page's script restores it before anyone follows it.
 */
export const LINK_CHECKS = ['ok', 'broken', 'unverified', 'not-checked'] as const;
export type LinkCheck = (typeof LINK_CHECKS)[number];

/** `followed` has none of the three */
export const LINK_RELS = ['followed', 'nofollow', 'sponsored', 'ugc'] as const;
export const LINK_SCOPES = ['internal', 'external'] as const;
/** `navigation` is inside the page's nav, header or footer */
export const LINK_PLACEMENTS = ['content', 'navigation'] as const;
export const LINK_SORTS = ['position', 'url', 'anchor', 'status', 'type'] as const;
export const TARGET_SORTS = ['pages', 'links', 'url', 'status'] as const;

type Sort<T extends string> = T | `-${T}`;

interface TargetFilters {
  scope?: (typeof LINK_SCOPES)[number];
  /** What came of the linked URL; `redirect` is one that redirects, whatever its end answers */
  check?: LinkCheck | 'redirect';
  /** Slices the rows; negative means all of them. Default 100. */
  limit?: number;
  offset?: number;
}

/** Links to a page (`in`) or on it (`out`) */
export interface LinkQuery extends TargetFilters {
  /** Default `in` */
  direction?: 'in' | 'out';
  type?: LinkType;
  rel?: (typeof LINK_RELS)[number];
  placement?: (typeof LINK_PLACEMENTS)[number];
  /** Status of the page at the other end, `404` or `4xx`: the source of an inlink, the target of an outlink */
  status?: string;
  /** Text in the other end's URL or the anchor text, whatever its case or accents */
  search?: string;
  /** Include links of the page to itself; they are counted either way */
  self?: boolean;
  /** Include, among the links to a page, those to a URL that redirects to it; they are counted either way */
  viaRedirects?: boolean;
  /**
   * Include the links read again on a URL that only redirects to the page
   * carrying them; they are counted either way
   */
  repeated?: boolean;
  /** `-` in front sorts from the largest. `url` and `status` are the other end's. Default `position`: crawl order, then page order. */
  sort?: Sort<(typeof LINK_SORTS)[number]>;
}

/** Linked URLs with a problem, each with the pages that carry it */
export interface LinkTargetQuery extends TargetFilters {
  /** Status the linked URL answered, `404` or `4xx` */
  status?: string;
  /** Text in its URL */
  search?: string;
  /** Default `-pages`: on most pages first */
  sort?: Sort<(typeof TARGET_SORTS)[number]>;
  /** Pages listed with each URL; negative means all. `pages` counts them all either way. Default 10. */
  sources?: number;
}

/** What the links of a whole audit are listed as: one by one, by the URL they lead to, or by their text */
export const LINK_LISTS = ['links', 'targets', 'anchors'] as const;
export type LinkList = (typeof LINK_LISTS)[number];
/** `url` is the linked URL, `source` the page it is on */
export const LINK_LIST_SORTS = {
  links: ['position', 'source', 'url', 'anchor', 'status', 'type'],
  targets: ['links', 'pages', 'nofollow', 'anchors', 'url', 'status'],
  anchors: ['links', 'pages', 'targets', 'anchor'],
} as const satisfies Record<LinkList, readonly string[]>;

/**
 * The links of a whole audit. Every list answers from the same links, those
 * the filters leave: a target or an anchor stands for as many rows of `links`
 * as its own `links` says.
 *
 * Without `type` they are the `<a>` links on other pages, `links` of
 * {@link LinkCounts}: a canonical and a redirect are listed when asked for.
 */
export interface AllLinksQuery extends TargetFilters {
  /** Default `links` */
  list?: LinkList;
  type?: LinkType;
  rel?: (typeof LINK_RELS)[number];
  placement?: (typeof LINK_PLACEMENTS)[number];
  /** Status the linked URL answered, `404` or `4xx` */
  status?: string;
  /** Text in what the list shows, whatever its case or accents: the URL of a target, the text of an anchor, and for a link either of them or its page's URL */
  search?: string;
  /** Only links to exactly this URL, as linked */
  target?: string;
  /** Only links with exactly this text */
  anchor?: string;
  /** Only links without a text */
  withoutAnchor?: boolean;
  /** Include links of a page to itself */
  self?: boolean;
  /** Include links read again on a URL that only redirects to the page carrying them */
  repeated?: boolean;
  /** One of the list's {@link LINK_LIST_SORTS}, `-` in front for the largest first. Default `position` for links, `-links` for the other two. */
  sort?: string;
}

/** What a whole audit has, before any filter: the same numbers as {@link LinkCounts}, over every page */
export interface AllLinksCounts extends Omit<LinkCounts, 'viaRedirects' | 'listed' | 'listedBroken'> {
  /** Distinct URLs the links name */
  targets: number;
}

/** Rows the list has with each `check`, under the other filters; `all` without one */
export type LinkCheckCounts = Record<LinkCheck | 'redirect' | 'all', number>;

/** A linked URL. Every number is of the links the filters leave. */
export interface TargetSummary {
  target: LinkRow['target'];
  links: number;
  /** Distinct pages they are on */
  pages: number;
  nofollow: number;
  /** Distinct texts they have; a link without one adds none */
  anchors: number;
}

/** What links without a text, or with one same text, come to */
export interface AnchorNumbers {
  links: number;
  /** Distinct pages they are on */
  pages: number;
  /** Distinct URLs they lead to */
  targets: number;
}

/** A text links have: exactly this one, its case included. For an image it is the alt text. */
export interface AnchorSummary extends AnchorNumbers {
  anchor: string;
  /** How many of the links are images */
  images: number;
  /** Where they lead, when it is one URL */
  onlyTarget: LinkRow['target'] | null;
}

/** One link, the same in either direction */
export interface LinkRow {
  source: {
    url: string;
    /** Status its URL first answered; null when nothing did */
    status: number | null;
    /** Set when the URL redirects: the links are those of the page it leads to */
    redirectsTo: string | null;
  };
  target: {
    /** As linked, without its fragment */
    url: string;
    internal: boolean;
    check: LinkCheck;
    /** Status its last response gave; null when it was not asked or did not answer */
    status: number | null;
    /** Where its redirects end */
    redirectsTo: string | null;
    /** Why it is broken or unverified */
    reason: string | null;
    /** The audit has a page for it, under this address */
    page: string | null;
  };
  /** Its text, or its image's alt text; empty when it has neither */
  anchor: string;
  type: LinkType;
  nofollow: boolean;
  sponsored: boolean;
  ugc: boolean;
  placement: (typeof LINK_PLACEMENTS)[number];
}

/**
 * Counts over the whole list, before any filter.
 *
 * A link is an `<a>`, with text or an image, on another page. A canonical, a
 * redirect, a link that arrives through a redirect and a page's links to
 * itself are not in `links`, nor in what is counted of them; each has its own
 * number. A page is counted once, whatever URLs redirect to it.
 */
export interface LinkCounts {
  links: number;
  /** Distinct pages the links are on, or for those on a page the distinct URLs they name. For links in: `audit_pages.inlinks`. */
  pages: number;
  followed: number;
  nofollow: number;
  internal: number;
  external: number;
  broken: number;
  unverified: number;
  notChecked: number;
  redirected: number;
  /** The page's links to itself */
  self: number;
  /** Pages that name this address as their canonical; for links out, 1 when the page's canonical is another address */
  canonicals: number;
  /** URLs that redirect straight here; for links out, 1 when the URL itself redirects */
  redirects: number;
  /** Links on other pages to a URL that redirects here */
  viaRedirects: { links: number; pages: number };
  /** Links read again on a URL that only redirects to the page carrying them */
  repeated: number;
  /** Rows of the list without a filter: links, canonicals and redirects */
  listed: number;
  /** Of those, the ones whose target is broken */
  listedBroken: number;
}

export interface LinkTargetRow {
  target: LinkRow['target'];
  /** Links to it on other pages, as in {@link LinkCounts} */
  links: number;
  /** Distinct pages those are on */
  pages: number;
  /** Pages that name it as their canonical */
  canonicals: number;
  /** URLs that redirect straight to it */
  redirects: number;
  /** Its own page's links to it */
  self: number;
  /** Links read again on a URL that only redirects to the page carrying them */
  repeated: number;
  /** Pages that name it in any of the first three ways */
  carriers: number;
  /** The first of the carriers, each with its first link to this URL */
  sources: Array<LinkRow['source'] & Pick<LinkRow, 'anchor' | 'type' | 'placement'>>;
}

const STATUS = /^([1-5])(xx|\d\d)$/i;

/** The lowest and highest status a filter names */
export function statusRange(status: string): [number, number] {
  const match = STATUS.exec(status.trim());
  if (!match) throw new PageQueryError(`"${status}" is not a status.`, 'Write a code or a class: 404, 4xx.');
  const base = Number(match[1]) * 100;
  return match[2]!.toLowerCase() === 'xx' ? [base, base + 99] : [Number(status), Number(status)];
}

function oneOf(name: string, value: string | undefined, allowed: readonly string[]): void {
  if (value !== undefined && !allowed.includes(value)) throw new PageQueryError(`"${value}" is not a ${name}.`, `It takes ${allowed.join(', ')}.`);
}

const signed = (names: readonly string[]) => names.flatMap((name) => [name, `-${name}`]);

/** @throws {PageQueryError} When the query names a value that does not exist */
export function checkLinkQuery(query: LinkQuery): void {
  oneOf('direction', query.direction, ['in', 'out']);
  oneOf('type', query.type, LINK_TYPES);
  oneOf('rel', query.rel, LINK_RELS);
  oneOf('placement', query.placement, LINK_PLACEMENTS);
  oneOf('sort', query.sort, signed(LINK_SORTS));
  checkTargets(query);
}

/** @throws {PageQueryError} When the query names a value that does not exist */
export function checkLinkTargetQuery(query: LinkTargetQuery): void {
  oneOf('sort', query.sort, signed(TARGET_SORTS));
  checkTargets(query);
}

/** @throws {PageQueryError} When the query names a value that does not exist */
export function checkAllLinksQuery(query: AllLinksQuery): void {
  oneOf('list', query.list, LINK_LISTS);
  oneOf('type', query.type, LINK_TYPES);
  oneOf('rel', query.rel, LINK_RELS);
  oneOf('placement', query.placement, LINK_PLACEMENTS);
  const list = query.list ?? 'links';
  oneOf(`sort of the ${list} list`, query.sort, signed(LINK_LIST_SORTS[list]));
  if (query.anchor && query.withoutAnchor) throw new PageQueryError('A link cannot have this text and none.', 'Ask for the text, or for links without one.');
  checkTargets(query);
}

function checkTargets(query: TargetFilters & { status?: string }): void {
  oneOf('scope', query.scope, LINK_SCOPES);
  oneOf('check', query.check, [...LINK_CHECKS, 'redirect']);
  if (query.status) statusRange(query.status);
}
