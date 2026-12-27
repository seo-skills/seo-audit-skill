import { withUpperCaseEscapes } from '../url-text.js';

/**
 * A URL as these rules compare two of them: lower-case host, no trailing
 * slash, the escapes in one case, the query kept.
 */
export function comparableUrl(url: string): string {
  try {
    const { protocol, host, pathname, search } = new URL(url);
    const path = pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
    return withUpperCaseEscapes(`${protocol}//${host.toLowerCase()}${path}${search}`);
  } catch {
    return url.toLowerCase().replace(/\/$/, '');
  }
}
