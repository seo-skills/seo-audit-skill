/**
 * The site's own files that do not exist, when most of its pages ask for them.
 *
 * One page that names a wrong file has a mistake of its own. The same 404 on
 * most pages is one file gone, or one wrong address in a shared template, and
 * the whole site goes without it.
 */
import type { AuditContext, FailedRequestInfo, MissingFiles } from '../types.js';
import { finalUrlOf } from '../crawler/url-filter.js';
import { sameSite, STATIC_TYPES } from './resources.js';

/** Fewer rendered pages say little about the site; the reports ask for as many before "every page" (`reporters/site-wide.ts`) */
const MIN_PAGES = 5;

/** The host whose rendered pages a page is counted with */
export function missingFilesHost(context: Pick<AuditContext, 'url' | 'finalUrl' | 'redirectChain'>): string {
  const url = finalUrlOf(context);
  return URL.canParse(url) ? new URL(url).host : '';
}

/**
 * A file of Google's ads. An ad asks for it by a path without a host, so it is
 * looked for on the site that shows the ad, where it never was.
 */
export function isAdFile(url: string): boolean {
  return URL.canParse(url) && new URL(url).pathname.startsWith('/pagead/');
}

/** A stylesheet, script, image or font of the page's own site that the server says is not there */
function isMissingOwnFile({ url, resourceType, statusCode }: FailedRequestInfo, pageUrl: string): boolean {
  return (statusCode === 404 || statusCode === 410) && STATIC_TYPES.has(resourceType) && sameSite(url, pageUrl) && !isAdFile(url);
}

/** @param pages - The pages of a finished crawl, each once; those not rendered are left out */
export function findMissingFiles(pages: Iterable<AuditContext>): Map<string, MissingFiles> {
  const hosts = new Map<string, { renderedPages: number; pagesByUrl: Map<string, number> }>();
  for (const context of pages) {
    const { renderDiagnostics } = context;
    if (!renderDiagnostics) continue;
    const name = missingFilesHost(context);
    let host = hosts.get(name);
    if (!host) hosts.set(name, (host = { renderedPages: 0, pagesByUrl: new Map() }));
    host.renderedPages++;
    const missing = renderDiagnostics.failedRequests.filter((request) => isMissingOwnFile(request, context.url));
    for (const url of new Set(missing.map((request) => request.url))) {
      host.pagesByUrl.set(url, (host.pagesByUrl.get(url) ?? 0) + 1);
    }
  }
  for (const [name, { renderedPages, pagesByUrl }] of hosts) {
    for (const [url, count] of pagesByUrl) if (count * 2 <= renderedPages) pagesByUrl.delete(url);
    if (renderedPages < MIN_PAGES || pagesByUrl.size === 0) hosts.delete(name);
  }
  return hosts;
}
