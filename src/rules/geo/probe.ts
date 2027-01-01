import type { AuditContext } from '../../types.js';
import { urlServiceFor } from '../../net/url-service.js';
import { turnedAwayWords, turnsAuditAway } from '../turned-away.js';

export interface ProbeResult {
  status: number;
  contentType: string;
  body: string;
}

/** How much of a probed file the GEO rules read */
const PROBE_BYTES = 16 * 1024;

/**
 * Fetch a URL once per audit. Later pages of the same crawl reuse the answer,
 * through the run's URL service.
 *
 * Only the start of the file is asked for. A cache can answer that range with a
 * 206 out of a stored "not found" page, so a 206 that is HTML is asked again
 * without the range, and that status is the one returned.
 *
 * @param context - The page being audited; its run owns the request
 * @param url - Absolute URL
 * @param headers - Extra request headers; they are part of the memo key
 * @returns The status, content type, and the first 4KB, or null on failure
 */
export async function probeOnce(
  context: Pick<AuditContext, 'url' | 'urls' | 'signal'>,
  url: string,
  headers: Record<string, string> = {}
): Promise<ProbeResult | null> {
  const urls = urlServiceFor(context);
  const info = await urls.get(url, {
    method: 'GET',
    ...(Object.keys(headers).length > 0 && { headers }),
    needBytes: PROBE_BYTES,
  });
  if (info.status === 0) return null;
  const result: ProbeResult = {
    // A server that honours the range answers 206 for a file that exists:
    // the same answer as a 200 to the question these rules ask
    status: info.status === 206 ? 200 : info.status,
    contentType: info.contentType ?? '',
    body: new TextDecoder('utf-8').decode(info.bytes ?? new Uint8Array(0)).slice(0, 4000),
  };
  if (info.status === 206 && looksLikeHtml(result)) {
    const whole = await urls.get(url, { method: 'GET', headers: { Accept: '*/*', ...headers } });
    // Without an answer this time, whether the file is there is not known
    if (whole.status === 0) return null;
    result.status = whole.status;
  }
  return result;
}

/**
 * Whether the answer leaves open if the file is there: none came, or the server
 * turned the request away (403, 429) or broke down (5xx). A 404 is an answer.
 */
export function leavesOpen(result: ProbeResult | null): boolean {
  return result === null || result.status === 403 || result.status === 429 || result.status >= 500;
}

/** Whether the server put the request off (429) or broke down (5xx) */
export const brokeDown = (status: number): boolean => status === 429 || status >= 500;

/**
 * Why an answer does not say whether a file the site is not known to have is
 * there, or null when it does: a 404 is an answer, and so is a 403 on a site
 * whose start page opens.
 */
export async function whyUnknown(context: AuditContext, result: ProbeResult | null): Promise<string | null> {
  if (result === null) return 'no answer';
  if (brokeDown(result.status)) return `HTTP ${result.status}`;
  return (await turnsAuditAway(context, result.status)) ? turnedAwayWords(result.status) : null;
}

/** The addresses that left it open, each with why: "/AGENTS.md (HTTP 502)" */
export async function leftOpen(context: AuditContext, checks: ReadonlyArray<{ path: string; result: ProbeResult | null }>): Promise<Array<{ path: string; why: string }>> {
  const open: Array<{ path: string; why: string }> = [];
  for (const { path, result } of checks) {
    const why = await whyUnknown(context, result);
    if (why !== null) open.push({ path, why });
  }
  return open;
}

/** True when a 200 body is an HTML document rather than the file we asked for. */
export function looksLikeHtml(result: ProbeResult): boolean {
  return /text\/html/i.test(result.contentType) || /^\s*<!doctype html/i.test(result.body) || /^\s*<html[\s>]/i.test(result.body);
}
