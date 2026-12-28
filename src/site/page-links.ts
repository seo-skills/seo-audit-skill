/**
 * The links a run found, one by one: what each page links to, and what came
 * of every URL they name. The site graph (`SiteContext`) keeps what the rules
 * need of them; this is the list a person reads, stored with the audit
 * (`storage/audits-db/link-store.ts`).
 *
 * Nothing here makes a request. A URL no check asked is `not-checked`.
 */
import type { AuditContext, ExternalLinkCheck, LinkInfo, SiteContext, UrlObservation, UrlRequester } from '../types.js';
import type { PageRecord } from './page-record.js';
import { verdictFor, type UrlFailure, type UrlInfo } from '../net/url-service.js';
import { redactUserinfo, stripUserinfo } from '../crawler/url-filter.js';
import { brokenReason, externalTarget, notCheckedReason, unverifiedReason } from './external-links.js';
import { isHiddenMailUrl } from './hidden-mail.js';
import { observedRedirectEnd } from './first-hops.js';
import type { LinkCheck, LinkType } from '../storage/audits-db/links-model.js';

/** One link as it stands on a page */
export interface PageLink {
  /** As linked, resolved; without its fragment or any credentials */
  url: string;
  internal: boolean;
  type: LinkType;
  /** Its text, or the alt text of its image; empty when it has neither */
  anchor: string;
  nofollow: boolean;
  sponsored: boolean;
  ugc: boolean;
  /** Inside the page's nav, header or footer */
  navigation: boolean;
}

/** One distinct linked URL */
export interface LinkTarget {
  url: string;
  internal: boolean;
  /** Position of the crawled page it is a form of; null when the run has none */
  page: number | null;
  check: LinkCheck;
  /** Status its last response gave; null when there was none, or it was not asked */
  status: number | null;
  /** Where its redirects end; null without any, or when that is not known */
  redirectsTo: string | null;
  /** Why it is broken, unverified or not checked, in words */
  reason: string | null;
}

/** The links of an audit stored in one go */
export interface AuditLinks {
  /** By the page's position */
  pages: ReadonlyMap<number, PageLink[]>;
  targets: readonly LinkTarget[];
}

function withoutFragment(url: string): string {
  const hash = url.indexOf('#');
  return hash === -1 ? url : url.slice(0, hash);
}

/** Links repeat across pages; parsing each once for credentials is the only cost worth avoiding */
const targetUrl = (href: string): string => withoutFragment(href.includes('@') ? stripUserinfo(href) : href);

const hostOf = (url: string): string => {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
};

const isWebUrl = (url: string): boolean => /^https?:/i.test(url);

/** The links on a page, in document order, then its canonical and its redirect when they lead elsewhere */
export function linksOfPage(context: Pick<AuditContext, 'links' | 'isInternalHost'> | undefined, record: PageRecord): PageLink[] {
  const found: PageLink[] = (context?.links ?? []).map((link: LinkInfo) => ({
    url: targetUrl(link.href),
    internal: link.isInternal,
    type: link.isImage ? 'image' : 'link',
    anchor: redactUserinfo(link.text.trim() || (link.imageAlt ?? '')),
    nofollow: link.isNoFollow,
    sponsored: link.isSponsored === true,
    ugc: link.isUgc === true,
    navigation: link.inChrome === true,
  }));
  const own = new Set([hostOf(record.url), ...(record.state === 'off-host' || !record.finalUrl ? [] : [hostOf(record.finalUrl)])]);
  const declared = (url: string, type: LinkType): PageLink => {
    const host = hostOf(url);
    const internal = own.has(host) || context?.isInternalHost?.(host) === true;
    return { url: withoutFragment(url), internal, type, anchor: '', nofollow: false, sponsored: false, ugc: false, navigation: false };
  };
  const { canonical, redirectTarget } = record;
  if (canonical && isWebUrl(canonical) && canonical !== record.url && canonical !== record.finalUrl) found.push(declared(canonical, 'canonical'));
  if (redirectTarget) found.push(declared(redirectTarget, 'redirect'));
  return found;
}

type Answer = Pick<LinkTarget, 'check' | 'status' | 'redirectsTo' | 'reason'>;

const NOT_CHECKED: Answer = { check: 'not-checked', status: null, redirectsTo: null, reason: null };

/** The 404 it answers is no visitor's: the page's script turns the link into `mailto:` first */
const HIDDEN_MAIL: Answer = { ...NOT_CHECKED, reason: 'a mail address Cloudflare hides, restored by a script on the page' };

/** What a status says of a link: a 4xx but 404 and 410 is the server refusing this check, as `links-broken-internal` reads it */
function answerOfStatus(status: number, redirectsTo: string | null): Answer {
  const verdict = verdictFor(status);
  if (verdict === 'ok') return { check: 'ok', status, redirectsTo, reason: null };
  return verdict === 'broken'
    ? { check: 'broken', status, redirectsTo, reason: brokenReason({ status }) }
    : { check: 'unverified', status, redirectsTo, reason: unverifiedReason({ status }) };
}

/** What the crawl recorded of a page is what its URL answered */
function answerOfPage(page: PageRecord, observed: UrlObservation | undefined): Answer {
  const status = page.statusCode || null;
  const redirectsTo = page.redirects > 0 ? page.finalUrl : null;
  switch (page.state) {
    case 'rate-limited':
      return { check: 'unverified', status, redirectsTo: null, reason: unverifiedReason({ status: page.statusCode, rateLimited: true }) };
    case 'redirect-loop':
      return { check: 'broken', status: null, redirectsTo: null, reason: 'redirects in a loop' };
    case 'error': {
      const broken = verdictFor(0, observed?.failure as UrlFailure | undefined) === 'broken';
      return { check: broken ? 'broken' : 'unverified', status, redirectsTo: null, reason: page.error ?? 'no response' };
    }
    default:
      return status === null ? { check: 'unverified', status, redirectsTo, reason: 'no response' } : answerOfStatus(status, redirectsTo);
  }
}

function answerOf({ end, first }: { end?: UrlInfo; first?: UrlInfo }): Answer {
  const info = end ?? (first && !(first.status >= 300 && first.status < 400) ? first : undefined);
  if (!info) return NOT_CHECKED;
  const broken = info.verdict === 'broken';
  const check = broken ? 'broken' : info.verdict === 'ok' ? 'ok' : 'unverified';
  const redirected = info.finalUrl !== info.url && withoutFragment(info.finalUrl) !== info.url;
  return {
    check,
    status: info.status || null,
    redirectsTo: redirected ? stripUserinfo(info.finalUrl) : null,
    reason: check === 'ok' ? null : broken ? brokenReason(info) : unverifiedReason(info),
  };
}

/** Why nothing is known of a linked URL */
function whyNotChecked(url: string, internal: boolean, external: ExternalLinkCheck | undefined): string {
  if (!isWebUrl(url)) return 'not a web address';
  const target = !internal && external ? externalTarget(url) : null;
  return target === null ? 'not asked in this run' : notCheckedReason(external!, target);
}

/**
 * What the run learned about each linked URL: from the page the crawl
 * fetched for it, else from its redirects and status checks.
 *
 * @param urls - The distinct linked URLs, and whether each is the site's own
 * @param known.unrestoredMail - Hidden mail addresses linked on a page without the script that restores them
 */
export async function resolveLinkTargets(
  urls: ReadonlyMap<string, boolean>,
  known: { pages: readonly PageRecord[]; site?: SiteContext | undefined; service?: UrlRequester | undefined; external?: ExternalLinkCheck | undefined; unrestoredMail?: ReadonlySet<string> | undefined }
): Promise<LinkTarget[]> {
  const { pages, site, service, external, unrestoredMail } = known;
  const keyOf = (url: string): string => {
    try {
      return site?.normalize(url) ?? url;
    } catch {
      return url;
    }
  };
  const byKey = new Map<string, PageRecord>();
  for (const page of pages) {
    const key = keyOf(page.url);
    const standing = byKey.get(key);
    if (!standing || (standing.state !== 'audited' && page.state === 'audited')) byKey.set(key, page);
  }

  const targets: LinkTarget[] = [];
  for (const [url, internal] of urls) {
    if (internal && isHiddenMailUrl(url) && !unrestoredMail?.has(url)) {
      targets.push({ url, internal, page: null, ...HIDDEN_MAIL });
      continue;
    }
    const page = byKey.get(keyOf(url));
    let answer: Answer | undefined;
    if (page && page.url === url) answer = answerOfPage(page, site?.formStatus?.get(url));
    if (!answer) {
      const end = observedRedirectEnd(site, url);
      if (end?.loop) answer = { check: 'broken', status: null, redirectsTo: null, reason: 'redirects in a loop' };
      else if (end) {
        answer = answerOfStatus(end.status, end.hops > 0 ? stripUserinfo(end.finalUrl) : null);
      }
    }
    if (!answer && !internal) {
      const target = externalTarget(url);
      const end = target ? external?.results.get(target) : undefined;
      if (end) answer = answerOf({ end });
    }
    if (!answer && service && isWebUrl(url)) answer = answerOf(await service.known(url));
    if (page && (!answer || answer.check === 'not-checked')) answer = answerOfPage(page, undefined);
    answer ??= NOT_CHECKED;
    if (answer.check === 'not-checked') answer = { ...answer, reason: whyNotChecked(url, internal, external) };
    targets.push({ url, internal, page: page?.position ?? null, ...answer });
  }
  return targets;
}
