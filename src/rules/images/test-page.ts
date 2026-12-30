/** A page for the image rules' tests, with the answers its image files would give */
import { load } from 'cheerio';
import { createAuditContext } from '../../crawler/fetcher.js';
import type { UrlInfo } from '../../net/url-service.js';
import type { AuditContext, RuleResult } from '../../types.js';
import { getRuleById } from '../registry.js';
import './index.js';

export const KB = 1024;
export const SITE = 'https://example.com';

/** A server's answer for a file: its size in bytes, null when it states none, or a status that is not 200 */
export type Answer = number | null | { status: number };

export function document(body: string, head = '', url = `${SITE}/`): AuditContext {
  const html = `<!doctype html><html lang="en"><head>${head}</head><body>${body}</body></html>`;
  return createAuditContext(url, { html, $: load(html), headers: {}, statusCode: 200, responseTime: 10 });
}

/** Its image files answer as `answers` says by the end of their address, the others with 20 KB, a small photo: a file worth converting, and none too heavy */
export function page(body: string, answers: Record<string, Answer> = {}, head = '', at?: string): AuditContext {
  const context = document(body, head, at);
  const answer = (url: string): UrlInfo => {
    const own = Object.entries(answers).find(([end]) => url.endsWith(end));
    const given = own ? own[1] : 20 * KB;
    const status = given !== null && typeof given === 'object' ? given.status : 200;
    return { url, status, verdict: status === 200 ? 'ok' : status === 404 ? 'broken' : 'unverified', contentLength: typeof given === 'number' ? given : null } as UrlInfo;
  };
  const files = context.images.flatMap(({ src, loaded }) => [src, ...(loaded ?? [])]);
  context.imageCheck = { notChecked: new Set(), results: new Map(files.map((url) => [url, answer(url)])) };
  return context;
}

export async function judge(ruleId: string, context: AuditContext): Promise<RuleResult> {
  return getRuleById(ruleId)!.run(context);
}
