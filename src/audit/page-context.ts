/**
 * What a run puts on a page's context beside the page itself: robots.txt, the
 * sitemaps and the certificate of the host that served it.
 */
import type { AuditContext, SitemapFetchResult } from '../types.js';
import { loadRobotsSnapshot, type RobotsSnapshot } from '../crawler/robots.js';
import { finalUrlOf } from '../crawler/url-filter.js';
import type { UrlService } from '../net/url-service.js';
import { throwIfAborted } from '../shared/errors.js';
import type { PageHtml } from './audit-recorder.js';
import type { ResolvedAuditorOptions } from './auditor-options.js';
import type { RuleSelection } from './rule-selection.js';

/** The robots.txt and sitemaps of one site, as a run read them */
export interface SiteFiles {
  robots: RobotsSnapshot;
  sitemap: SitemapFetchResult;
}

/** The rules that read `context.tls`: with none of them on, no certificate is read */
const CERTIFICATE_RULES = ['security-ssl-expiry', 'security-ssl-protocol'];

/**
 * The run's one reading of robots.txt for `siteUrl`'s origin: the one the
 * caller handed in when it is for this origin, else read now. A 429 is
 * waited out like a start page's; see `loadRobotsSnapshot`.
 */
export async function readRobots(
  siteUrl: string,
  options: Pick<ResolvedAuditorOptions, 'timeout' | 'signal' | 'robotsSnapshot' | 'maxRetryAfterMs' | 'onWaiting'>
): Promise<RobotsSnapshot> {
  throwIfAborted(options.signal);
  const origin = new URL(siteUrl).origin;
  const given = options.robotsSnapshot;
  if (given?.origin === origin) return given;
  const { onWaiting } = options;
  return loadRobotsSnapshot(origin, {
    timeoutMs: options.timeout,
    maxRetryAfterMs: options.maxRetryAfterMs,
    ...(options.signal && { signal: options.signal }),
    ...(onWaiting && {
      onWait: (waitMs: number, status: number) => onWaiting({ host: new URL(origin).host, waitMs, reason: 'rate-limited', status }),
    }),
  });
}

/** Put the run's robots.txt reading on a page, as every reader expects it */
export function applyRobots(context: AuditContext, robots: RobotsSnapshot, staging: boolean): void {
  context.robotsTxt = robots;
  context.robotsTxtStatus = robots.outcome;
  context.robotsTxtContent = robots.outcome === 'ok' ? robots.content : undefined;
  if (staging) context.staging = true;
}

/**
 * Copy shared sitemap data onto a page context
 */
export function applySitemapData(context: AuditContext, sitemap: SitemapFetchResult): void {
  context.sitemapContent = sitemap.content;
  context.sitemapContentUrl = sitemap.sources[0];
  context.sitemapUrls = sitemap.urls;
  context.sitemapUrlSources = sitemap.urlSources;
  context.sitemapEntries = sitemap.entries;
  context.sitemapIsIndex = sitemap.isIndex;
  context.sitemapDocuments = sitemap.documents;
  context.sitemapSkippedCount = sitemap.skippedSitemaps;
  context.sitemapComplete = sitemap.complete;
  context.sitemapGaps = sitemap.gaps;
}

/**
 * Put the certificate and TLS version of the host that served the page on
 * its context. One handshake per host and run (`UrlService.certificate`):
 * the first page of a host waits for it, the others read the answer.
 */
export async function applyCertificate(context: AuditContext, rules: RuleSelection, urls: UrlService | undefined): Promise<void> {
  const url = finalUrlOf(context);
  if (!url.startsWith('https:') || !CERTIFICATE_RULES.some((ruleId) => rules.willRun(ruleId))) return;
  context.tls = await urls!.certificate(url);
}

/** A page's HTML as served, and as rendered when a browser visited it */
export function htmlOf(context: AuditContext): PageHtml {
  // `in`, not a read: a parked page would unpack its document
  const rendered = 'renderedHtml' in context ? context.renderedHtml : undefined;
  return { source: context.html, ...(rendered !== undefined && { rendered }) };
}
