import type { AuditContext } from '../types.js';
import { siteOriginOf } from '../crawler/robots.js';
import { urlServiceFor } from '../net/url-service.js';

const TURNS_AWAY: ReadonlySet<number> = new Set([401, 403]);

/**
 * Whether a 401 or 403 is the site's answer to this audit, whatever it asks
 * for: the start page, which the audit could read before, is refused too. One
 * request a run, made only after such a status.
 */
export async function turnsAuditAway(context: AuditContext, status: number): Promise<boolean> {
  if (!TURNS_AWAY.has(status)) return false;
  const urls = urlServiceFor(context);
  // The headers of the requests it is compared with, and no body: that could be dropped from memory, and asked for again
  const start = await urls.get(urls.originUrl(`${siteOriginOf(context)}/`), { method: 'GET', headers: { Accept: '*/*' } });
  return TURNS_AWAY.has(start.status);
}

/** What such a status is reported as */
export const turnedAwayWords = (status: number): string => `HTTP ${status}, and the start page is refused now too`;
