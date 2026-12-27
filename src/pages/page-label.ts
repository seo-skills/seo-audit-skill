/**
 * How a page is named where its whole URL is too long to read: by its path,
 * after its host when the audit covered several, because "/" is then a page of
 * each of them. Pure and free of Node, so the reports and the UI share it.
 */
import type { AuditResult } from '../types.js';

function hostOf(url: string): string | null {
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

/** Whether the audit has pages of more than one host */
export function coversSeveralHosts({ coverage }: Pick<AuditResult, 'coverage'>): boolean {
  if ((coverage?.hosts?.length ?? 0) > 1) return true;
  let first: string | null = null;
  for (const url of coverage?.pages ?? []) {
    const host = hostOf(url);
    if (host === null) continue;
    first ??= host;
    if (host !== first) return true;
  }
  return false;
}

/**
 * `/pricing`, or `docs.example.com/pricing` with `withHost`. `home` is what the
 * root of the only host is called. Text that is not a URL is returned as it is.
 */
export function pageLabel(url: string, withHost: boolean, { home = '/', query = false } = {}): string {
  try {
    const { host, pathname, search } = new URL(url);
    const path = (pathname || '/') + (query ? search : '');
    if (withHost) return host + path;
    return path === '/' ? home : path;
  } catch {
    return url;
  }
}
